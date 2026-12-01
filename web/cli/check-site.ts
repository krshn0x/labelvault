import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chain, hex } from "../shared/chain";
import { SubmissionStatus as Status } from "../shared/generated";
import { fixture, localTestPayer, log, isLocal, REWARD } from "./fixture";
import { SiteError, siteClient } from "./site-client";

const rpcUrl = process.env.LABELVAULT_RPC ?? "http://127.0.0.1:18899";
const url = process.env.LABELVAULT_SITE ?? "http://127.0.0.1:18777";
assert(isLocal(rpcUrl) && isLocal(url));
const payer = await localTestPayer(rpcUrl);
const f = await fixture(rpcUrl, payer, { owner: payer });
const { owner, trainer, admin, reviewers: [one, two], caller, rpc } = f;
await f.prepare();
const ownerApi = siteClient(url, rpc);
const trainerApi = siteClient(url, rpc);
const firstApi = siteClient(url, rpc);
const secondApi = siteClient(url, rpc);
const outsiderApi = siteClient(url, rpc);
const anon = siteClient(url, rpc);
assert.equal((await anon.request<{ wallet: null }>()).wallet, null);
await ownerApi.signIn(owner, true);
await trainerApi.signIn(trainer);
await firstApi.signIn(one);
await secondApi.signIn(two);
await outsiderApi.signIn(caller);
const id = BigInt(Date.now()) * 1_000n;
const campaign = await f.open(id, 1);
const apiTask = { campaign: campaign.campaign, taskIndex: 0 };
const query = `?campaign=${campaign.campaign}&task=0`;
type Detail = { detail: { nextReview: number | null; task: { visible: { text: string; level: string } | null;
  status: Status; notes: { body: string }[]; canReview: boolean; canClaim: boolean } | null } };
const view = async (api: ReturnType<typeof siteClient>) => (await api.request<Detail>(undefined, query)).detail.task;

const campaignDraft = await ownerApi.stage({ kind: "campaign", campaignId: id.toString(), mint: f.mint,
  reward: REWARD.toString(), title: "Synthetic product sentiment", prompts: ["Label the sentiment of this sample review."] });
const competingDraft = await ownerApi.stage({ kind: "campaign", campaignId: id.toString(), mint: f.mint,
  reward: REWARD.toString(), title: "Alternative title", prompts: ["An alternative off-chain prompt."] });
await assert.rejects(ownerApi.publish(campaignDraft.id, false), e => e instanceof SiteError && e.code === 409);
const funding = await ownerApi.sign(owner, { kind: "draft", id: campaignDraft.id });
const copies = await Promise.all([ownerApi.publish(campaignDraft.id), ownerApi.publish(campaignDraft.id)]);
assert.deepEqual(copies, [{ published: true }, { published: true }]);
await assert.rejects(ownerApi.publish(competingDraft.id, false),
  e => e instanceof SiteError && e.code === 409 && /already published/.test(e.message));
assert.equal(await view(ownerApi), null);

const answer = "Positive. The synthetic customer liked the fit and battery life. PRIVATE_SYNTHETIC_END";
const answerDraft = await trainerApi.stage({ kind: "answer", ...apiTask, body: answer });
const incorrect = await trainerApi.stage({ kind: "answer", ...apiTask, body: "Different content that was never signed" });
await assert.rejects(trainerApi.publish(answerDraft.id, false), e => e instanceof SiteError && e.code === 409);
await trainerApi.sign(trainer, { kind: "draft", id: answerDraft.id });
await assert.rejects(trainerApi.publish(incorrect.id, false), e => e instanceof SiteError && e.code === 409);
assert.equal((await view(firstApi))?.visible, null);
assert.equal((await firstApi.request<Detail>(undefined, query)).detail.nextReview, null);
await trainerApi.publish(answerDraft.id);
assert.equal((await firstApi.request<Detail>(undefined, query)).detail.nextReview, 0);
assert.equal((await view(ownerApi))?.visible, null);
assert.deepEqual((await view(firstApi))?.visible, { text: answer, level: "full" });
assert.deepEqual((await view(trainerApi))?.visible, { text: answer, level: "full" });
assert.equal((await view(outsiderApi))?.visible, null);
assert(!JSON.stringify(await anon.request(undefined, query)).includes(answer));

for (const [i, api, signer] of [[0, firstApi, one], [1, secondApi, two]] as const) {
  const review = await api.stage({ kind: "review", ...apiTask, body: `Synthetic review note ${i}`, approve: true, rating: 4 });
  await api.sign(signer, { kind: "draft", id: review.id });
  await api.publish(review.id);
  if (i === 0) {
    assert.deepEqual((await view(trainerApi))?.notes, []);
    assert.equal((await view(firstApi))?.visible, null);
    assert.equal((await firstApi.request<Detail>(undefined, query)).detail.nextReview, null);
    assert.equal((await secondApi.request<Detail>(undefined, query)).detail.nextReview, 0);
  }
}
const preview = await view(ownerApi);
assert.equal(preview?.status, Status.Accepted);
assert.equal(preview.visible?.level, "preview");
assert(!preview.visible.text.includes("PRIVATE_SYNTHETIC_END"));
assert.equal((await view(outsiderApi))?.visible, null);
assert.equal((await view(trainerApi))?.notes.length, 2);
const [accepted] = await chain(rpc).submissions(campaign.keys, campaign.campaign);
assert(accepted);
assert.equal(hex(accepted.answerHash), hex(answerDraft.fingerprint));
await f.travel(accepted.windowEnd + 10n);
const settlement = await outsiderApi.sign(caller, { kind: "settle", ...apiTask });
assert.deepEqual((await view(ownerApi))?.visible, { text: answer, level: "full" });
assert.equal((await view(outsiderApi))?.visible, null);
assert.equal((await view(firstApi))?.canClaim, true);
await firstApi.sign(one, { kind: "claim", ...apiTask });
assert.equal((await view(firstApi))?.canClaim, false);
await secondApi.sign(two, { kind: "claim", ...apiTask });
await ownerApi.sign(owner, { kind: "close", campaign: campaign.campaign });
await ownerApi.sign(owner, { kind: "withdraw", campaign: campaign.campaign });
assert.equal(await f.balance(campaign.escrow), 0n);
const state = { campaign: campaign.campaign, submission: campaign.keys[0], mint: f.mint, funding, settlement,
  owner: owner.address, trainer: trainer.address, reviewers: [one.address, two.address], answer };
const output = process.env.LABELVAULT_DEMO_STATE
  ? resolve(process.env.LABELVAULT_DEMO_STATE)
  : fileURLToPath(new URL("../../.demo/local-site.json", import.meta.url));
await mkdir(dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(state, null, 2));
log({ checkpoint: "Local wallet authentication, content verification and escrow workflow passed",
  campaign: campaign.campaign, settlement, escrow: 0n, admin: admin.address });
