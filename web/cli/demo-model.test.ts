import assert from "node:assert/strict";
import test from "node:test";
import {
  answerFingerprint, campaignBalance, DEMO_WINDOW, exportDataset, initialCampaigns, makeCampaign, submitAnswer, vote, type DemoTask,
} from "../components/labelvault/demo-model";

test("the local demo illustrates majority decisions, settlement, claims and escrow releases", async () => {
  const [campaign] = initialCampaigns();
  const answer = "Positive";
  const fingerprint = await answerFingerprint(campaign.id, 0, answer);
  assert.equal(fingerprint.length, 64);
  assert.notEqual(fingerprint, await answerFingerprint(campaign.id, 0, "Negative"));
  let task: DemoTask = submitAnswer(campaign, 0, answer, fingerprint, 100);
  task = vote(task, 1, true, 5, "Agreed", 200);
  assert.throws(() => vote(task, 1, true, 5, "Duplicated", 201), /once/);
  task = vote(task, 2, false, 2, "Disagreed", 300);
  assert.equal(task.status, "Awaiting review");
  task = vote(task, 3, true, 5, "Confirmed", 400);
  assert.equal(task.status, "Accepted");
  assert.equal(task.deadline, 400 + DEMO_WINDOW);
  campaign.tasks[0] = task;
  assert.equal(campaignBalance(campaign).released, 250_000n);
  assert.equal(exportDataset(campaign), "");
  campaign.tasks[0] = { ...task, status: "Settled", reviews: task.reviews.map(review => ({ ...review, claimed: review.approve })) };
  assert.equal(campaignBalance(campaign).paid, 2_250_000n);
  assert.equal(JSON.parse(exportDataset(campaign)).demo, true);
  assert.equal(JSON.parse(exportDataset(campaign)).answerFingerprint, fingerprint);
  campaign.closed = true;
  const balance = campaignBalance(campaign);
  assert.equal(balance.released, 5_250_000n);
  campaign.withdrawn = balance.released.toString();
  assert.equal(campaignBalance(campaign).escrow, 0n);
});

test("demo input validates prompt and reward and enforces trainer access", () => {
  assert.throws(() => makeCampaign("test", { title: "", reward: "1", prompts: ["x"] }));
  assert.throws(() => makeCampaign("test", { title: "Demo", reward: "0", prompts: ["x"] }));
  const campaign = makeCampaign("test", { title: "Demo", reward: "1000000", prompts: ["x"] });
  assert.throws(() => submitAnswer(campaign, 0, "x", "hash", 100), /not available/);
});
