import assert from "node:assert/strict";
import { hashText, hex, unhex } from "../shared/chain";
import { SubmissionStatus } from "../shared/generated";
import { type fixture, REWARD } from "./fixture";
import { siteClient } from "./site-client";
import type { DemoState, SeedCheckpoint } from "./demo-state";
import type { Instruction, KeyPairSigner } from "@solana/kit";

type Fixture = Awaited<ReturnType<typeof fixture>>;
const prompts = [
  "Read this synthetic cafe review. Classify the sentiment and give a short justification. ‘The latte was smooth and the barista was welcoming.’",
  "Label the sentiment and explain your choice. ‘The service was slow, but the food was excellent.’",
  "Label the sentiment. ‘I ordered the sandwich at noon and was served at 12:15.’",
  "Label the sentiment. ‘The package arrived damaged and I had to return it.’",
  "Label the sentiment. ‘The new design made the reporting dashboard easier to read.’",
  "Label the sentiment. ‘The shop closed before the posted time.’",
  "Label the sentiment. ‘The bag has two zippers and measures thirty centimeters.’",
  "Label the sentiment. ‘The booking process was clear and quick.’",
  "Label the sentiment. ‘The keyboard is light, but the keys are too loud.’",
  "Label the sentiment. ‘The filter stopped working after two days.’",
];
const answers = [
  "Positive. The customer praises both the latte and the warm service, with no criticism or qualifiers.",
  "Mixed. The reviewer criticizes slow service while giving a clearly positive assessment of the food.",
];

type Api = ReturnType<typeof siteClient>;

export async function seedCampaign(f: Fixture, site: string | null, checkpoint: SeedCheckpoint,
  save: () => Promise<void>, version: 0 | 1 = 1): Promise<NonNullable<DemoState["campaign"]>> {
  const id = BigInt(checkpoint.campaignId);
  const { owner, trainer, reviewers, rpc } = f;
  const c = await f.open(id, prompts.length);
  async function connect(signer: KeyPairSigner) {
    if (!site) return null;
    const api = siteClient(site, rpc);
    await api.signIn(signer);
    return api;
  }
  const ownerApi = await connect(owner);
  const trainerApi = await connect(trainer);
  const reviewerApis = await Promise.all(reviewers.map(connect));

  // Save the exact draft before signing. On retry its fingerprint and publication ID
  // must survive even when the transaction landed and the HTTP response was lost.
  async function step(key: string, signer: KeyPairSigner, api: Api | null, payload: object,
    applied: (fingerprint: string) => Promise<boolean>, build: (fingerprint: Uint8Array) => Promise<Instruction>) {
    let draft = checkpoint.drafts[key];
    if (api && !draft) {
      const staged = await api.stage(payload);
      draft = { id: staged.id, fingerprint: hex(staged.fingerprint) };
      checkpoint.drafts[key] = draft;
      await save();
    }
    const fingerprint = draft?.fingerprint ?? await hashText(JSON.stringify(payload));
    if (!await applied(fingerprint)) {
      await f.transact(signer, key, [await build(unhex(fingerprint))], { version });
    }
    if (api) await api.publish(draft.id);
  }

  const csv = ["prompt", ...prompts.map(prompt => '"' + prompt.replaceAll('"', '""') + '"')].join("\n");
  await step("Fund campaign", owner, ownerApi, { kind: "campaign", campaignId: checkpoint.campaignId,
    mint: f.mint, reward: REWARD.toString(), title: "Sentiment Lab · campaign 01", dataset: { format: "csv", text: csv } },
  async () => {
    const data = await f.ledger.campaign(c.campaign);
    if (!data) return false;
    assert.equal(data.owner, owner.address);
    assert.equal(data.campaignId, id);
    assert.equal(data.mint, f.mint);
    assert.equal(data.reward, REWARD);
    assert.equal(data.taskCount, prompts.length);
    return true;
  }, async () => c.create());

  if (!await f.ledger.trainerAccess(c.campaign, trainer.address)) {
    await f.transact(owner, "Approve campaign trainer", [await c.approveTrainer()]);
  }
  const submissions = [];
  for (const [index, answer] of answers.entries()) {
    const task = { campaign: c.campaign, taskIndex: index };
    const submission = async () => (await c.submissions())[index];
    await step(`Submit task ${index}`, trainer, trainerApi, { kind: "answer", ...task, body: answer },
      async fingerprint => {
        const data = await submission();
        if (!data) return false;
        assert.equal(data.trainer, trainer.address);
        assert.equal(hex(data.answerHash), fingerprint);
        return true;
      }, fingerprint => c.submit(index, trainer, fingerprint));

    const votes = index === 0 ? [true, true] : [true, false, true];
    for (const [i, approve] of votes.entries()) {
      const reviewer = reviewers[i];
      const rating = approve ? 4 : 2;
      const body = approve ? "The answer reflects the sample." : "The justification needs more detail.";
      await step(`Review task ${index} by reviewer ${i + 1}`, reviewer, reviewerApis[i],
        { kind: "review", ...task, body, approve, rating }, async fingerprint => {
          const data = await f.ledger.review(c.keys[index], reviewer.address);
          if (!data) return false;
          assert.equal(data.approve, approve);
          assert.equal(data.rating, rating);
          assert.equal(hex(data.noteHash), fingerprint);
          return true;
        }, fingerprint => c.review(index, reviewer, approve, rating, fingerprint));
    }
    if (index === 1) {
      await step("Owner rejection after tiebreak", owner, ownerApi,
        { kind: "reason", ...task, body: "The label needs separate ratings for service and food." }, async fingerprint => {
          const data = await submission();
          if (data?.status !== SubmissionStatus.RejectedByOrganization) return false;
          assert.equal(hex(data.reasonHash), fingerprint);
          return true;
        }, fingerprint => c.reject(index, owner, fingerprint));
    }
    const data = await submission();
    assert(data);
    if (index === 0) assert(data.status === SubmissionStatus.Accepted || data.status === SubmissionStatus.Settled);
    else assert.equal(data.status, SubmissionStatus.RejectedByOrganization);
    submissions.push({ taskIndex: index, submission: c.keys[index], answer,
      settlesAfter: data.status === SubmissionStatus.RejectedByOrganization ? null : new Date(Number(data.windowEnd) * 1_000).toISOString() });
  }
  return { address: c.campaign, campaignId: checkpoint.campaignId, taskCount: prompts.length, escrow: c.escrow, submissions };
}
