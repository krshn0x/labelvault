import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chain, ensureAta, hex } from "../shared/chain";
import { SubmissionStatus as Status } from "../shared/generated";
import { fixture, localTestPayer, log, isLocal, PRICE, REWARD } from "./fixture";
import { seedCampaign } from "./seed-workflow";
import type { SeedCheckpoint } from "./demo-state";
import { SiteError, siteClient } from "./site-client";

const rpcUrl = process.env.LABELVAULT_RPC ?? "http://127.0.0.1:18899";
const url = process.env.LABELVAULT_SITE ?? "http://127.0.0.1:18777";
assert(isLocal(rpcUrl) && isLocal(url));
const payer = await localTestPayer(rpcUrl);
const f = await fixture(rpcUrl, payer, { owner: payer, localRehearsal: true });
const { owner, trainer, admin, reviewers: [one, two, three], caller, rpc } = f;
await f.prepare();
const ownerApi = siteClient(url, rpc);
const trainerApi = siteClient(url, rpc);
const firstApi = siteClient(url, rpc);
const secondApi = siteClient(url, rpc);
const thirdApi = siteClient(url, rpc);
const outsiderApi = siteClient(url, rpc);
const anon = siteClient(url, rpc);
assert.equal((await anon.request<{ wallet: null }>()).wallet, null);
await ownerApi.signIn(owner, true);
await trainerApi.signIn(trainer);
await firstApi.signIn(one);
await secondApi.signIn(two);
await thirdApi.signIn(three);
await outsiderApi.signIn(caller);
const id = BigInt(Date.now()) * 1_000n;
const prompts = ["Label the sentiment of this sample review, then justify it.", "Label a second sample.", "This task stays open."];
const campaign = await f.open(id, prompts.length);
const apiTask = { campaign: campaign.campaign, taskIndex: 0 };
const query = `?campaign=${campaign.campaign}&task=0`;
const exportQuery = `?campaign=${campaign.campaign}&export=jsonl`;
type Detail = { detail: { prompts: string[]; progress: Record<string, number>; nextReview: number | null; task: { visible: { text: string; level: string } | null;
  status: Status; notes: { body: string }[]; canReview: boolean; canClaim: boolean } | null } };
const view = async (api: ReturnType<typeof siteClient>) => (await api.request<Detail>(undefined, query)).detail.task;

const campaignFields = { kind: "campaign", campaignId: id.toString(), mint: f.mint,
  reward: REWARD.toString(), title: "Synthetic product sentiment" };
const csv = { ...campaignFields, dataset: { format: "csv", text: `prompt\n${prompts.map(value => `"${value}"`).join("\n")}` } };
const bad = { ...campaignFields, dataset: { format: "jsonl", text: '{"prompt":"First task"}\n{invalid\n{"prompt":4}' } };
const draftsBefore = await ownerApi.request<{ drafts: unknown[] }>();
await assert.rejects(ownerApi.stage(bad), error => error instanceof SiteError && error.code === 422 &&
  JSON.stringify(error.issues?.map(issue => issue.line)) === "[2,3]");
assert.deepEqual(await ownerApi.request<{ drafts: unknown[] }>().then(value => value.drafts), draftsBefore.drafts);
const quote = await ownerApi.request<{ taskCount: number; pricePerTask: string; totalDeposit: string }>({ op: "previewCampaign", payload: csv });
assert.equal(quote.taskCount, prompts.length);
assert.equal(quote.pricePerTask, PRICE.toString());
assert.equal(quote.totalDeposit, (PRICE * BigInt(prompts.length)).toString());
const jsonl = { ...campaignFields, dataset: { format: "jsonl", text: prompts.map(prompt => JSON.stringify({ prompt })).join("\n") } };
assert.deepEqual(await ownerApi.request({ op: "previewCampaign", payload: jsonl }), quote);
const campaignDraft = await ownerApi.request<{ id: string; quote: typeof quote }>({ op: "stage", payload: csv });
assert.deepEqual(campaignDraft.quote, quote);
const competingDraft = await ownerApi.stage({ ...campaignFields, title: "Alternative title", prompts });
await assert.rejects(ownerApi.publish(campaignDraft.id, false), e => e instanceof SiteError && e.code === 409);
const funding = await ownerApi.sign(owner, { kind: "draft", id: campaignDraft.id }, [campaign.create()]);
assert.deepEqual(await ownerApi.request({ op: "transactionStatus", signature: funding }), { status: "finalized" });
await assert.rejects(anon.request({ op: "transactionStatus", signature: funding }),
  error => error instanceof SiteError && error.code === 401);
await assert.rejects(ownerApi.request({ op: "transactionStatus", signature: "invalid" }),
  error => error instanceof SiteError && error.code === 400);
assert.equal(await f.balance(campaign.escrow), BigInt(quote.totalDeposit));
const copies = await Promise.all([ownerApi.publish(campaignDraft.id), ownerApi.publish(campaignDraft.id)]);
assert.deepEqual(copies, [{ published: true }, { published: true }]);
await assert.rejects(ownerApi.publish(competingDraft.id, false),
  e => e instanceof SiteError && e.code === 409 && /already published/.test(e.message));
assert.equal(await view(ownerApi), null);
const imported = (await ownerApi.request<Detail>(undefined, query)).detail;
assert.deepEqual(imported.prompts, prompts);
assert.equal(imported.progress.unsubmitted, 3);
await assert.rejects(anon.exportLabels(exportQuery), error => error instanceof SiteError && error.code === 401);
await assert.rejects(outsiderApi.exportLabels(exportQuery), error => error instanceof SiteError && error.code === 403);

const answer = "Positive. The synthetic customer liked the fit and battery life. PRIVATE_SYNTHETIC_END";
await ownerApi.sign(owner, { kind: "approveTrainer", campaign: campaign.campaign, trainer: trainer.address }, [await campaign.approveTrainer()]);
const answerDraft = await trainerApi.stage({ kind: "answer", ...apiTask, body: answer });
const incorrect = await trainerApi.stage({ kind: "answer", ...apiTask, body: "Different content that was never signed" });
await assert.rejects(trainerApi.publish(answerDraft.id, false), e => e instanceof SiteError && e.code === 409);
await trainerApi.sign(trainer, { kind: "draft", id: answerDraft.id }, [await campaign.submit(0, trainer, answerDraft.fingerprint)]);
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
  await api.sign(signer, { kind: "draft", id: review.id }, [await campaign.review(0, signer, true, 4, review.fingerprint)]);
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
assert.deepEqual(await ownerApi.exportLabels(exportQuery), { settled: 0, exported: 0, rows: [] });
const rejectedTask = { campaign: campaign.campaign, taskIndex: 1 };
const rejectedAnswer = await trainerApi.stage({ kind: "answer", ...rejectedTask, body: "Synthetic answer destined for owner rejection" });
await trainerApi.sign(trainer, { kind: "draft", id: rejectedAnswer.id }, [await campaign.submit(1, trainer, rejectedAnswer.fingerprint)]);
await trainerApi.publish(rejectedAnswer.id);
for (const [api, signer, approve] of [[firstApi, one, true], [secondApi, two, false], [thirdApi, three, true]] as const) {
  const review = await api.stage({ kind: "review", ...rejectedTask, body: "Synthetic tiebreak review", approve, rating: 4 });
  await api.sign(signer, { kind: "draft", id: review.id }, [await campaign.review(1, signer, approve, 4, review.fingerprint)]);
  await api.publish(review.id);
  if (signer === two) assert.equal((await ownerApi.request<Detail>(undefined, query)).detail.progress.awaitingReview, 1);
}
const reason = await ownerApi.stage({ kind: "reason", ...rejectedTask, body: "Synthetic rejection reason" });
await ownerApi.sign(owner, { kind: "draft", id: reason.id }, [await campaign.reject(1, owner, reason.fingerprint)]);
await ownerApi.publish(reason.id);
const [accepted] = await chain(rpc).submissions(campaign.keys, campaign.campaign);
assert(accepted);
assert.equal(hex(accepted.answerHash), hex(answerDraft.fingerprint));
await f.travel(accepted.windowEnd + 10n);
const settlement = await outsiderApi.sign(caller, { kind: "settle", ...apiTask }, await campaign.settle(0));
const settledCampaign = (await ownerApi.request<Detail>(undefined, query)).detail;
assert.deepEqual(settledCampaign.progress, { total: 3, unsubmitted: 1, awaitingReview: 0, accepted: 0,
  rejectedByReviewers: 0, rejectedByOrganization: 1, settled: 1, expired: 0 });
assert.deepEqual(await ownerApi.exportLabels(exportQuery), { settled: 1, exported: 1, rows: [{
  campaign: campaign.campaign, taskIndex: 0, prompt: prompts[0], submission: campaign.keys[0],
  answerFingerprint: hex(accepted.answerHash), answer,
}] });
assert.deepEqual((await view(ownerApi))?.visible, { text: answer, level: "full" });
assert.equal((await view(outsiderApi))?.visible, null);
assert.equal((await view(firstApi))?.canClaim, true);
await firstApi.sign(one, { kind: "claim", ...apiTask }, await campaign.claim(0, one));
assert.equal((await view(firstApi))?.canClaim, false);
await secondApi.sign(two, { kind: "claim", ...apiTask }, await campaign.claim(0, two));
await assert.rejects(firstApi.sign(one, { kind: "claim", ...rejectedTask }, await campaign.claim(1, one)));
await assert.rejects(thirdApi.sign(three, { kind: "claim", ...rejectedTask }, await campaign.claim(1, three)));
await ownerApi.sign(owner, { kind: "close", campaign: campaign.campaign }, [campaign.close()]);
await ownerApi.sign(owner, { kind: "withdraw", campaign: campaign.campaign }, [await ensureAta(owner, owner.address, f.mint), campaign.withdraw()]);
assert.equal(await f.balance(campaign.escrow), 0n);
const state = { campaign: campaign.campaign, submission: campaign.keys[0], mint: f.mint, funding, settlement,
  owner: owner.address, trainer: trainer.address, reviewers: [one.address, two.address], answer };
const output = process.env.LABELVAULT_DEMO_STATE
  ? resolve(process.env.LABELVAULT_DEMO_STATE)
  : fileURLToPath(new URL("../../.demo/local-site.json", import.meta.url));
await mkdir(dirname(output), { recursive: true });
await writeFile(output, JSON.stringify(state, null, 2));
log({ checkpoint: "Local dataset import, wallet authentication, review, settlement and export passed",
  campaign: campaign.campaign, settlement, escrow: 0n, admin: admin.address });

// Lose the process after funding confirms, before it can publish the campaign.
// Resume from the last durable draft and run the same checkpoint again after completion.
const checkpoint: SeedCheckpoint = { campaignId: (id + 1n).toString(), drafts: {} };
let saved = JSON.stringify(checkpoint);
const interrupted = { ...f, transact: async (...args: Parameters<typeof f.transact>) => {
  await f.transact(...args);
  throw new Error("Interrupted after funding");
} };
await assert.rejects(seedCampaign(interrupted, url, checkpoint, async () => { saved = JSON.stringify(checkpoint); }, 0),
  /Interrupted after funding/);
const resumed: SeedCheckpoint = JSON.parse(saved);
const actions: string[] = [];
const recovering = { ...f, transact: async (...args: Parameters<typeof f.transact>) => {
  actions.push(args[1]);
  return f.transact(...args);
} };
const persist = async () => { saved = JSON.stringify(resumed); };
const recovered = await seedCampaign(recovering, url, resumed, persist, 0);
assert(!actions.includes("Fund campaign"));
assert(actions.includes("Review task 1 by reviewer 3"));
assert(actions.includes("Owner rejection after tiebreak"));
actions.length = 0;
assert.deepEqual(await seedCampaign(recovering, url, JSON.parse(saved), persist, 0), recovered);
assert.deepEqual(actions, []);
log({ checkpoint: "Interrupted campaign recovered with one deposit; completed replay sent zero transactions",
  campaign: recovered.address });
