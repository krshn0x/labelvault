import { campaignFunding, MAX_TOKEN_AMOUNT } from "@/shared/funding";
import { MAX_PROMPT_LENGTH, MAX_TASKS } from "@/shared/dataset";

export const DEMO_SHARES = { trainerBps: 4000, reviewerBps: 3000, treasuryBps: 1500, buybackBps: 1500 };
export const DEMO_UNIT = 1_000_000n;
export const DEMO_WINDOW = 72 * 60 * 60 * 1000;

export type DemoRole = "organization" | "trainer" | "reviewer";
export type DemoStatus = "Open" | "Awaiting review" | "Accepted" | "Rejected by reviewers" | "Rejected by organization" | "Settled" | "Expired";
export type DemoReview = { reviewer: number; approve: boolean; rating: number; note: string; claimed: boolean };
export type DemoTask = {
  prompt: string;
  status: DemoStatus;
  answer?: string;
  fingerprint?: string;
  reviews: DemoReview[];
  deadline?: number;
  reason?: string;
};
export type DemoCampaign = {
  id: string;
  title: string;
  reward: string;
  tasks: DemoTask[];
  trainerApproved: boolean;
  closed: boolean;
  withdrawn: string;
};
export type CampaignInput = { title: string; reward: string; prompts: string[] };

export function quoteCampaign(input: CampaignInput) {
  if (!input.title.trim() || input.title.trim().length > 90) throw new Error("Enter a campaign name of up to 90 characters.");
  if (!/^\d{1,20}$/.test(input.reward) || BigInt(input.reward) <= 0n || BigInt(input.reward) > MAX_TOKEN_AMOUNT) {
    throw new Error("Enter a positive reward in token base units.");
  }
  if (!input.prompts.length || input.prompts.length > MAX_TASKS ||
      input.prompts.some(prompt => !prompt.trim() || prompt.length > MAX_PROMPT_LENGTH)) {
    throw new Error(`Enter 1–${MAX_TASKS} prompts, each up to ${MAX_PROMPT_LENGTH} characters.`);
  }
  return campaignFunding(BigInt(input.reward), input.prompts.length, DEMO_SHARES);
}

export function makeCampaign(id: string, input: CampaignInput, approved = false): DemoCampaign {
  quoteCampaign(input);
  return {
    id, title: input.title.trim(), reward: input.reward,
    tasks: input.prompts.map(prompt => ({ prompt: prompt.trim(), status: "Open", reviews: [] })),
    trainerApproved: approved, closed: false, withdrawn: "0",
  };
}

export function initialCampaigns(): DemoCampaign[] {
  return [makeCampaign("sample-sentiment", {
    title: "Product review sentiment",
    reward: "1000000",
    prompts: [
      "Classify the sentiment: The replacement arrived a day early and works perfectly.",
      "Classify the sentiment: The packaging was damaged, but the product is fine.",
      "Classify the sentiment: The headphones broke after two days.",
    ],
  }, true)];
}

export async function answerFingerprint(campaign: string, index: number, answer: string) {
  const message = new TextEncoder().encode(JSON.stringify({ campaign, taskIndex: index, answer }));
  const digest = await crypto.subtle.digest("SHA-256", message);
  return Array.from(new Uint8Array(digest), byte => byte.toString(16).padStart(2, "0")).join("");
}

export function submitAnswer(campaign: DemoCampaign, index: number, answer: string, fingerprint: string, now: number) {
  const task = campaign.tasks[index];
  if (!task || campaign.closed || !campaign.trainerApproved || task.status !== "Open") throw new Error("This task is not available to the trainer.");
  const label = answer.trim();
  if (!label || label.length > 8000) throw new Error("Enter an answer of up to 8,000 characters.");
  return { ...task, status: "Awaiting review" as const, answer: label, fingerprint, deadline: now + DEMO_WINDOW };
}

export function vote(task: DemoTask, reviewer: number, approve: boolean, rating: number, note: string, now: number): DemoTask {
  if (task.status !== "Awaiting review" || now >= (task.deadline ?? 0)) throw new Error("This submission is no longer open for review.");
  if (reviewer < 1 || reviewer > 3 || task.reviews.some(item => item.reviewer === reviewer)) throw new Error("Each reviewer can vote once.");
  if (!Number.isInteger(rating) || rating < 1 || rating > 5 || !note.trim()) throw new Error("Enter a verdict, rating and review note.");
  const reviews = [...task.reviews, { reviewer, approve, rating, note: note.trim(), claimed: false }];
  const approvals = reviews.filter(item => item.approve).length;
  const rejections = reviews.length - approvals;
  if (approvals >= 2) return { ...task, reviews, status: "Accepted", deadline: now + DEMO_WINDOW };
  if (rejections >= 2) return { ...task, reviews, status: "Rejected by reviewers" };
  return { ...task, reviews };
}

export function campaignBalance(campaign: DemoCampaign) {
  const quote = quoteCampaign({ title: campaign.title, reward: campaign.reward, prompts: campaign.tasks.map(task => task.prompt) });
  let released = 0n;
  let paid = 0n;
  const settlement = quote.trainerReward + quote.treasuryShare + quote.buybackShare;
  const acceptedRelease = quote.pricePerTask - settlement - 2n * quote.reviewFee;
  for (const task of campaign.tasks) {
    if (task.status === "Rejected by reviewers" || task.status === "Rejected by organization" || task.status === "Expired" ||
        (task.status === "Open" && campaign.closed)) released += quote.pricePerTask;
    if (task.status === "Accepted" || task.status === "Settled") released += acceptedRelease;
    if (task.status === "Settled") {
      paid += settlement + BigInt(task.reviews.filter(review => review.claimed).length) * quote.reviewFee;
    }
  }
  const withdrawn = BigInt(campaign.withdrawn);
  return { ...quote, paid, released: released - withdrawn, escrow: quote.totalDeposit - paid - withdrawn };
}

export function exportDataset(campaign: DemoCampaign) {
  return campaign.tasks.flatMap((task, taskIndex) => task.status === "Settled" ? [JSON.stringify({
    demo: true, campaign: campaign.id, taskIndex, prompt: task.prompt,
    answer: task.answer, answerFingerprint: task.fingerprint,
  })] : []).join("\n");
}
