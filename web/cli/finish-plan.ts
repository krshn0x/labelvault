import { SubmissionStatus as Status } from "../shared/generated";

// Pure decision logic for session 2, driven only by on-chain state so that any rerun resumes safely.
export type ChainSubmission = { taskIndex: number; status: Status; windowEnd: bigint; trainer: string; answerHash: string } | null;
export type ChainReview = { approve: boolean; feeClaimed: boolean } | null;
export type CampaignView = { open: boolean; released: bigint; price: bigint; reviewFee: bigint;
  reward: bigint; treasuryShare: bigint; buybackShare: bigint };

const MATCHING_REVIEWERS = 2n;
const finalApprove = (status: Status) => status === Status.Settled || status === Status.Accepted;

export function planFinish(submissions: ChainSubmission[], reviews: ChainReview[][], now: bigint) {
  const settle: number[] = [];
  const expire: number[] = [];
  const claim: { taskIndex: number; reviewer: number }[] = [];
  const waiting: { taskIndex: number; windowEnd: bigint; secondsLeft: bigint }[] = [];
  const awaitingReview: number[] = [];
  for (const [taskIndex, submission] of submissions.entries()) {
    if (!submission) continue;
    if (submission.status === Status.AwaitingReview) {
      if (now >= submission.windowEnd) expire.push(taskIndex);
      else awaitingReview.push(taskIndex);
      continue;
    }
    if (submission.status === Status.Accepted) {
      if (now >= submission.windowEnd) settle.push(taskIndex);
      else waiting.push({ taskIndex, windowEnd: submission.windowEnd, secondsLeft: submission.windowEnd - now });
    }
    for (const [reviewer, review] of (reviews[taskIndex] ?? []).entries()) {
      if ((submission.status === Status.Settled || settle.includes(taskIndex)) && review && review.approve && !review.feeClaimed) claim.push({ taskIndex, reviewer });
    }
  }
  const cleanupReady = !expire.length && !settle.length && !claim.length && !waiting.length && !awaitingReview.length;
  return { expire, settle, claim, waiting, awaitingReview, cleanupReady };
}

/** The escrow balance the program must still hold for this campaign (REQ-58), excluding unsolicited deposits. */
export function expectedEscrow(campaign: CampaignView, submissions: ChainSubmission[], reviews: ChainReview[][]) {
  let owed = campaign.released;
  for (const [taskIndex, submission] of submissions.entries()) {
    if (!submission) { if (campaign.open) owed += campaign.price; continue; }
    if (submission.status === Status.AwaitingReview) { owed += campaign.price; continue; }
    if (submission.status === Status.Accepted) owed += campaign.reward + campaign.treasuryShare + campaign.buybackShare;
    if (!finalApprove(submission.status)) continue;
    const claimed = BigInt((reviews[taskIndex] ?? []).filter(review =>
      review && review.approve === finalApprove(submission.status) && review.feeClaimed).length);
    owed += (MATCHING_REVIEWERS - claimed) * campaign.reviewFee;
  }
  return owed;
}

export type ExportRow = { campaign: string; taskIndex: number; prompt: string; submission: string; answerFingerprint: string; answer: string };

/** Checks an owner export against finalized chain state and the answers session 1 submitted. */
export function verifyExport(input: {
  campaign: string; keys: string[]; submissions: ChainSubmission[]; answers: Map<number, string>;
  export: { settled: number; exported: number; rows: ExportRow[] };
}) {
  const problems: string[] = [];
  const settled = input.submissions.flatMap((s, i) => s?.status === Status.Settled ? [i] : []);
  if (input.export.settled !== settled.length) problems.push(`settled header ${input.export.settled} != chain ${settled.length}`);
  if (input.export.exported !== input.export.rows.length) problems.push("exported header does not match the row count");
  const seen = new Set<number>();
  for (const row of input.export.rows) {
    const submission = input.submissions[row.taskIndex];
    if (seen.has(row.taskIndex)) problems.push(`task ${row.taskIndex} exported twice`);
    seen.add(row.taskIndex);
    if (row.campaign !== input.campaign) problems.push(`task ${row.taskIndex} names another campaign`);
    if (submission?.status !== Status.Settled) { problems.push(`task ${row.taskIndex} is exported but not settled`); continue; }
    if (row.submission !== input.keys[row.taskIndex]) problems.push(`task ${row.taskIndex} has the wrong submission address`);
    if (row.answerFingerprint !== submission.answerHash) problems.push(`task ${row.taskIndex} fingerprint differs from chain`);
    const expected = input.answers.get(row.taskIndex);
    if (expected !== undefined && row.answer !== expected) problems.push(`task ${row.taskIndex} answer differs from the submitted answer`);
  }
  for (const index of settled) if (!seen.has(index)) problems.push(`settled task ${index} is missing from the export`);
  return problems;
}
