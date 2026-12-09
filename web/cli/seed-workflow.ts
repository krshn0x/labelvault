import assert from "node:assert/strict";
import { chain } from "../shared/chain";
import { SubmissionStatus } from "../shared/generated";
import { fixture, log, REWARD, sleep } from "./fixture";
import { siteClient } from "./site-client";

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

async function seed(f: Fixture, site?: string) {
  const id = BigInt(Date.now()) * 1_000n;
  const { owner, trainer, reviewers, rpc, transact } = f;
  const c = await f.open(id, prompts.length);
  const ownerApi = site ? siteClient(site, rpc) : null;
  const trainerApi = site ? siteClient(site, rpc) : null;
  const reviewerApis = site ? reviewers.slice(0, 2).map(() => siteClient(site, rpc)) : [];
  if (ownerApi && trainerApi) {
    await ownerApi.signIn(owner);
    await trainerApi.signIn(trainer);
    for (const [i, api] of reviewerApis.entries()) await api.signIn(reviewers[i]);
  }
  async function finalized() {
    const finalizedChain = chain(rpc);
    for (let attempt = 0; attempt < 45; attempt++) {
      if (await finalizedChain.campaign(c.campaign)) return;
      await sleep(1_000);
    }
    throw new Error("The campaign did not finalize on devnet");
  }
  const campaignDraft = ownerApi ? await ownerApi.stage({ kind: "campaign", campaignId: id.toString(), mint: f.mint,
    reward: REWARD.toString(), title: "Sentiment Lab · campaign 01", prompts }) : null;
  const funding = await transact(owner, "Fund the devnet ten-task demonstration", [c.create()], { version: 1 });
  await finalized();
  if (ownerApi && campaignDraft) await ownerApi.publish(campaignDraft.id);
  const submissions = [];
  for (const [index, answer] of answers.entries()) {
    const task = { campaign: c.campaign, taskIndex: index };
    const draft = trainerApi ? await trainerApi.stage({ kind: "answer", ...task, body: answer }) : null;
    const submit = await transact(trainer, `Submit devnet task ${index + 1}`, [await c.submit(index, trainer, draft?.fingerprint)], { version: 1 });
    if (trainerApi && draft) await trainerApi.publish(draft.id);
    const reviews = [];
    for (const [i, reviewer] of reviewers.slice(0, 2).entries()) {
      const api = reviewerApis[i];
      const review = api ? await api.stage({ kind: "review", ...task, body: "The classification reflects the entire sample.", approve: true, rating: 4 }) : null;
      reviews.push(await transact(reviewer, `Approve devnet task ${index + 1}`,
        [await c.review(index, reviewer, true, 4, review?.fingerprint)], { version: 1 }));
      if (api && review) await api.publish(review.id);
    }
    const accepted = (await c.submissions())[index];
    assert(accepted?.status === SubmissionStatus.Accepted);
    const settlesAfter = new Date(Number(accepted.windowEnd) * 1_000).toISOString();
    const proof = { task: index + 1, taskIndex: index, submission: c.keys[index], answer, submit, reviews, settlesAfter };
    submissions.push(proof);
    log(proof);
  }
  return { campaign: c.campaign, campaignId: id.toString(), taskCount: prompts.length, escrow: c.escrow,
    funding, trainer: trainer.address, submissions };
}

export const draftSeed = (f: Fixture, site: string) => seed(f, site);
export const devnetProof = (f: Fixture) => seed(f);
