import { getWallets } from "@wallet-standard/app";
import type { CampaignStatus, SubmissionStatus } from "@/shared/generated/types";
import type { DatasetIssue } from "@/shared/dataset";

export type Provider = ReturnType<ReturnType<typeof getWallets>["get"]>[number];
export type Account = Provider["accounts"][number];
export type WalletConnection = { provider: Provider; account: Account };

export type Draft = {
  id: string;
  kind: "campaign" | "answer" | "review" | "reason" | string;
  campaign: string;
  taskIndex: number | null;
};

export type CampaignTile = {
  address: string;
  title: string;
  owner: string;
};

export type ReviewNote = {
  body: string;
  approve: boolean;
  rating: number;
};

export type Task = {
  key: string;
  index?: number;
  status: SubmissionStatus;
  windowEnd: string;
  trainer: string;
  fingerprint: string;
  visible: { text: string; level: "full" | "preview" } | null;
  canReview: boolean;
  canClaim: boolean;
  claimed: boolean;
  notes: ReviewNote[];
  reason: string | null;
  queuedAt?: number | null;
};

export type CampaignProgress = {
  total?: number;
  unsubmitted: number;
  awaitingReview: number;
  accepted: number;
  rejectedByReviewers: number;
  rejectedByOrganization: number;
  settled: number;
  expired: number;
};

export type Detail = CampaignTile & {
  status: CampaignStatus;
  mint: string;
  taskCount: number;
  submittedCount: number;
  reward: string;
  price: string;
  reviewFee: string;
  treasuryShare: string;
  buybackShare: string;
  released: string;
  vault: string | null;
  prompts: string[];
  statuses: {
    key: string;
    index?: number;
    status: SubmissionStatus | null;
    self: boolean;
  }[];
  progress: CampaignProgress;
  task: Task | null;
  nextReview: number | null;
  trainerApproved: boolean;
};

export type Config = {
  admin: string;
  treasuryWallet: string;
  buybackWallet: string;
  approvalWindowSecs: string;
  trainerBps: number;
  reviewerBps: number;
  treasuryBps: number;
  buybackBps: number;
};

export type VaultState = {
  program: string;
  mint: string | null;
  wallet: string | null;
  admin?: boolean;
  reviewer?: boolean;
  campaigns?: CampaignTile[];
  detail?: Detail | null;
  drafts?: Draft[];
  config?: Config | null;
  nextRequestCursor?: string | null;
  pendingRequests?: { wallet: string }[];
};

export type FundingQuote = {
  mint?: string;
  decimals?: number;
  taskCount: number;
  pricePerTask: string;
  totalDeposit: string;
  reviewFee: string;
  treasuryShare: string;
  buybackShare: string;
};

export type WorkspaceSeat = "Campaigns" | "My campaigns" | "Review desk" | "Administration";

export type TxStepKey = "staged" | "wallet" | "broadcast" | "finality" | "published";
export type TxStepStatus = "pending" | "active" | "done" | "error";

export type TxLifecycle = {
  open: boolean;
  title: string;
  subtitle: string;
  draftId?: string;
  fingerprint?: string;
  signature?: string;
  step: TxStepKey;
  error?: string;
  needsRetryPublish?: boolean;
};

export const SOLANA_CHAIN = "solana:devnet";

export const explorerUrl = (path: string) =>
  `https://explorer.solana.com/${path}?cluster=devnet`;

export const shortAddress = (text: string, head = 5, tail = 5) =>
  text.length <= head + tail + 1 ? text : `${text.slice(0, head)}…${text.slice(-tail)}`;

export const formatUnits = (value: string | bigint | null | undefined) => {
  if (value === null || value === undefined) return "—";
  try {
    return BigInt(value).toLocaleString("en-US");
  } catch {
    return String(value);
  }
};

export function formatScaledUnits(value: string | bigint, decimals: number): string {
  const amount = BigInt(value);
  if (decimals <= 0) return amount.toLocaleString("en-US");
  const base = 10n ** BigInt(decimals);
  const whole = amount / base;
  const frac = (amount % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return frac ? `${whole.toLocaleString("en-US")}.${frac}` : whole.toLocaleString("en-US");
}

export function formatRemainingWindow(endMs: number, nowMs: number): string {
  if (nowMs <= 0) return "Calculating…";
  const diff = endMs - nowMs;
  if (diff <= 0) return "Window closed · Ready to settle";
  const totalMins = Math.floor(diff / 60_000);
  const hours = Math.floor(totalMins / 60);
  const mins = totalMins % 60;
  if (hours >= 24) {
    const days = Math.floor(hours / 24);
    const remHours = hours % 24;
    return `${days}d ${remHours}h ${mins}m remaining`;
  }
  return `${hours}h ${mins}m remaining`;
}

export const errorMessage = (error: unknown) =>
  error instanceof Error ? error.message : "Something went wrong";

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public issues?: DatasetIssue[],
  ) {
    super(message);
  }
}

export async function vaultRequest<T>(
  body?: Record<string, unknown>,
  query = "",
): Promise<T> {
  const result = await fetch(
    `/api/vault${query}`,
    body
      ? {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify(body),
          cache: "no-store",
        }
      : { cache: "no-store" },
  );
  const json = await result.json().catch(() => {
    throw new ApiError(result.status, "The workspace did not return a response. Try refreshing.");
  }) as { error?: string; issues?: DatasetIssue[] };
  if (!result.ok) {
    throw new ApiError(result.status, json.error ?? "Request failed", json.issues);
  }
  return json as T;
}
