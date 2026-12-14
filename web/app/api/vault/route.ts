import { sql, and, asc, desc, eq, isNotNull, isNull, lt } from "drizzle-orm";
import { createNoopSigner, getAddressEncoder, isSignature, signature, type Address, type Instruction } from "@solana/kit";
import { fetchMaybeToken, getMintDecoder, getMintSize, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { z } from "zod";
import { env, getDb } from "#vault-db";
import { CapacityError, cleanup, insertDraft, rateLimit } from "@/db/limits";
import { challenges, content, reviewerRequests, sessions } from "@/db/schema";
import {
  programDataPda, trainerAccessPda, APPROVAL_WINDOW, asAddress, ata, campaignPda, chain, configPda, encoder, ensureAta,
  fromBase64, hashText, hex, reviewPda, reviewerPda, rpcFor, submissionPda, unhex, unsignedTransaction, type Rpc,
} from "@/shared/chain";
import { NetworkError, isLoopbackUrl, verifyDevnetRpc } from "@/shared/network";
import {
  getRevokeReviewerInstruction, getRotateConfigInstruction, getApproveTrainerInstruction, getRevokeTrainerInstruction, getExpireSubmissionInstruction,
  CampaignStatus, SubmissionStatus, LABELVAULT_PROGRAM_ADDRESS,
  getApproveReviewerInstruction, getClaimReviewFeeInstruction, getCloseCampaignInstruction,
  getCreateCampaignInstruction, getInitializeConfigInstruction, getRejectSubmissionInstruction,
  getSettleSubmissionInstruction, getSubmitAnswerInstruction, getSubmitReviewInstruction,
  getWithdrawReleasedInstruction,
} from "@/shared/generated";
import { visibleAnswer } from "@/shared/visibility";
import { DatasetError, MAX_PROMPT_LENGTH, MAX_TASKS, parseDataset } from "@/shared/dataset";
import { campaignFunding, MAX_TOKEN_AMOUNT } from "@/shared/funding";

const walletAddress = z.string().transform((value, ctx) => {
  try { return asAddress(value); }
  catch { ctx.addIssue({ code: "custom", message: "Invalid Solana address" }); return z.NEVER; }
});
const uint64 = z.string().regex(/^\d{1,20}$/).transform(BigInt).refine(v => v <= MAX_TOKEN_AMOUNT);
const taskIndex = z.number().int().min(0).max(MAX_TASKS - 1);
const text = z.string().trim().min(1).max(8_000);
const campaignFields = z.object({ kind: z.literal("campaign"), campaignId: uint64, mint: walletAddress,
  reward: uint64.refine(v => v > 0n), title: z.string().trim().min(1).max(90) });
const campaignPayload = campaignFields.extend({ prompts: z.array(text.max(MAX_PROMPT_LENGTH)).min(1).max(MAX_TASKS),
  dataset: z.never().optional() });
const dataset = z.object({ format: z.enum(["csv", "jsonl"]), text: z.string().max(450_000) }).strict();
const importedCampaign = campaignFields.extend({ dataset, prompts: z.never().optional() });
const payload = z.discriminatedUnion("kind", [
  campaignPayload,
  z.object({ kind: z.literal("answer"), campaign: walletAddress, taskIndex, body: text }),
  z.object({ kind: z.literal("review"), campaign: walletAddress, taskIndex, body: text,
    approve: z.boolean(), rating: z.number().int().min(1).max(5) }),
  z.object({ kind: z.literal("reason"), campaign: walletAddress, taskIndex, body: text }),
]);
const draftId = z.string().uuid();
const requestSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("challenge"), wallet: walletAddress }),
  z.object({ op: z.literal("signIn"), id: draftId, signature: z.string().min(80).max(100) }),
  z.object({ op: z.literal("signOut") }),
  z.object({ op: z.literal("transactionStatus"), signature: z.string().refine(isSignature) }),
  z.object({ op: z.literal("previewCampaign"), payload: z.union([importedCampaign, campaignPayload]) }),
  z.object({ op: z.literal("stage"), payload: z.union([importedCampaign, payload]) }),
  z.object({ op: z.literal("publish"), id: draftId }),
  z.object({ op: z.literal("requestReviewAccess") }),
  z.object({ op: z.literal("discardDraft"), id: draftId }),
  z.object({ op: z.literal("dismissReviewRequest"), wallet: walletAddress }),
  z.object({ op: z.literal("build"), version: z.union([z.literal(0), z.literal(1)]), action: z.discriminatedUnion("kind", [
    z.object({ kind: z.literal("draft"), id: draftId }),
    z.object({ kind: z.literal("setup"), treasury: walletAddress, buyback: walletAddress }),
    z.object({ kind: z.literal("approve"), reviewer: walletAddress }),
    z.object({ kind: z.literal("revokeReviewer"), reviewer: walletAddress }),
    z.object({ kind: z.literal("rotatePayees"), treasury: walletAddress, buyback: walletAddress }),
    z.object({ kind: z.literal("approveTrainer"), campaign: walletAddress, trainer: walletAddress }),
    z.object({ kind: z.literal("revokeTrainer"), campaign: walletAddress, trainer: walletAddress }),
    z.object({ kind: z.literal("expire"), campaign: walletAddress, taskIndex }),
    z.object({ kind: z.literal("close"), campaign: walletAddress }),
    z.object({ kind: z.literal("withdraw"), campaign: walletAddress }),
    z.object({ kind: z.literal("settle"), campaign: walletAddress, taskIndex }),
    z.object({ kind: z.literal("claim"), campaign: walletAddress, taskIndex }),
  ]) }),
]);

type Row = typeof content.$inferSelect;
type Db = ReturnType<typeof getDb>;
type Chain = ReturnType<typeof chain>;
type Campaign = NonNullable<Awaited<ReturnType<Chain["campaign"]>>>;
type Submission = NonNullable<Awaited<ReturnType<Chain["submissions"]>>[number]>;
class RequestError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

const SESSION_AGE = 8 * 60 * 60;
const CHALLENGE_AGE = 5 * 60 * 1000;
const privateHeaders = { "Cache-Control": "private, no-store", Vary: "Cookie" };
const stringify = (value: unknown) => JSON.stringify(value, (_, data) => typeof data === "bigint" ? data.toString() : data);
const response = (data: unknown, status = 200, headers = {}) =>
  new Response(stringify(data), { status,
    headers: { "Content-Type": "application/json", ...privateHeaders, ...headers } });

function sessionCookie(request: Request) {
  return new URL(request.url).protocol === "https:" ? "__Host-labelvault" : "labelvault";
}
function cookie(request: Request, token: string, age: number) {
  const name = sessionCookie(request);
  return `${name}=${token}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${name.startsWith("__Host") ? "; Secure" : ""}`;
}
function sessionToken(request: Request) {
  const name = sessionCookie(request);
  return request.headers.get("Cookie")?.split(";").map(v => v.trim()).find(v => v.startsWith(`${name}=`))?.split("=")[1];
}
async function currentWallet(request: Request, db: Db) {
  const token = sessionToken(request);
  if (!token || !/^[0-9a-f]{64}$/.test(token)) return null;
  const [session] = await db.select().from(sessions).where(eq(sessions.digest, await hashText(token)));
  return session && session.expires > Date.now() ? asAddress(session.wallet) : null;
}
async function getDraft(db: Db, id: string, wallet: Address) {
  const [row] = await db.select().from(content).where(and(eq(content.id, id), eq(content.author, wallet)));
  if (!row) throw new RequestError(404, "Saved content was not found");
  return row;
}
async function publishedContent(db: Db, kind: string, account: string) {
  const [row] = await db.select().from(content)
    .where(and(eq(content.kind, kind), eq(content.account, account), isNotNull(content.published)));
  return row;
}
async function loadCampaign(ledger: Chain, key: Address) {
  const campaign = await ledger.campaign(key);
  if (!campaign) throw new RequestError(404, "Campaign is not finalized on-chain");
  return campaign;
}
async function loadPublishedCampaign(ledger: Chain, row: Row) {
  const key = asAddress(row.account);
  const data = await loadCampaign(ledger, key);
  const metadata = campaignPayload.parse(JSON.parse(row.body));
  if (data.owner !== row.author || data.campaignId !== metadata.campaignId || data.mint !== metadata.mint ||
      data.reward !== metadata.reward || data.taskCount !== metadata.prompts.length) {
    throw new RequestError(409, "Published campaign does not match its on-chain account");
  }
  return { key, data, metadata };
}
async function loadSubmission(ledger: Chain, campaign: Address, index: number) {
  const key = await submissionPda(campaign, index);
  const [submission] = await ledger.submissions([key], campaign);
  return { key, submission };
}
function ownerOnly(campaign: Campaign, wallet: Address) {
  if (campaign.owner !== wallet) throw new RequestError(403, "Connect the campaign owner wallet");
}
// The frontend only signs on solana:devnet, so a non-loopback RPC must report the devnet genesis hash.
// Loopback is exempt for the local Surfpool checks; a deployed Worker cannot reach it.
let verifiedRpcUrl: string | undefined;
async function needsRpc() {
  const url = env.SOLANA_RPC_URL;
  if (!url) throw new RequestError(503, "The Solana RPC binding is missing");
  const rpc = rpcFor(url);
  if (isLoopbackUrl(url) || verifiedRpcUrl === url) return rpc;
  try {
    await verifyDevnetRpc(rpc);
    verifiedRpcUrl = url;
  } catch (error) {
    if (!(error instanceof NetworkError)) throw error;
    console.error("Solana RPC network mismatch", error.message);
    throw new RequestError(503, "The API is not connected to Solana devnet");
  }
  return rpc;
}
const bytes = () => hex(crypto.getRandomValues(new Uint8Array(32)));
const contentHash = (salt: string, body: string) => hashText(`labelvault-v1:${salt}:${body}`);

function normalizeCampaign(input: z.output<typeof importedCampaign>) {
  const { dataset: source, ...fields } = input;
  return { ...fields, prompts: parseDataset(source) };
}

async function quoteCampaign(rpc: Rpc, ledger: Chain, input: z.output<typeof campaignPayload>) {
  const [config, mint] = await Promise.all([
    ledger.config(), rpc.getAccountInfo(input.mint, { commitment: "finalized", encoding: "base64" }).send(),
  ]);
  if (!config) throw new RequestError(409, "The program has no finalized configuration");
  if (!mint.value || mint.value.owner !== TOKEN_PROGRAM_ADDRESS) throw new RequestError(422, "Use a finalized classic SPL token mint");
  const raw = fromBase64(mint.value.data[0]);
  if (raw.length !== getMintSize()) throw new RequestError(422, "Use a finalized classic SPL token mint");
  const token = getMintDecoder().decode(raw);
  if (token.freezeAuthority.__option !== "None") throw new RequestError(422, "Campaign mints must have no freeze authority");
  if (!token.isInitialized) throw new RequestError(422, "Use an initialized SPL token mint");
  try {
    return { mint: input.mint, decimals: token.decimals, ...campaignFunding(input.reward, input.prompts.length, config) };
  } catch (error) {
    if (error instanceof RangeError) throw new RequestError(422, error.message);
    throw error;
  }
}

async function stage(db: Db, ledger: Chain, wallet: Address, input: z.output<typeof payload>) {
  let account: Address;
  let campaign: Address;
  let index: number | null = null;
  let body: string;
  switch (input.kind) {
    case "campaign":
      campaign = account = await campaignPda(wallet, input.campaignId);
      if (await ledger.campaign(account)) throw new RequestError(409, "This campaign already exists");
      body = stringify(input);
      break;
    default: {
      campaign = input.campaign;
      index = input.taskIndex;
      const data = await loadCampaign(ledger, campaign);
      if (index >= data.taskCount) throw new RequestError(400, "Task is outside the campaign");
      const { key, submission } = await loadSubmission(ledger, campaign, index);
      account = key;
      if (input.kind === "answer" && !await ledger.trainerAccess(campaign, wallet)) {
        throw new RequestError(403, "The campaign owner must approve this trainer first");
      }
      if (input.kind === "answer" && (submission || data.status === CampaignStatus.Closed)) {
        throw new RequestError(409, "This task is unavailable for submissions");
      }
      if (input.kind === "review") {
        if (wallet === data.owner || !await ledger.reviewer(wallet)) throw new RequestError(403, "This wallet cannot review this campaign");
        if (submission?.status !== SubmissionStatus.AwaitingReview || submission.trainer === wallet ||
            await ledger.review(key, wallet)) throw new RequestError(409, "This task is unavailable for review");
        account = await reviewPda(key, wallet);
      }
      if (input.kind === "reason") {
        ownerOnly(data, wallet);
        if (submission?.status !== SubmissionStatus.Accepted) throw new RequestError(409, "Only an accepted answer can be rejected");
      }
      body = stringify(input);
    }
  }
  const salt = bytes();
  const fingerprint = await contentHash(salt, body);
  const id = crypto.randomUUID();
  await insertDraft(db, { id, kind: input.kind, account, campaign, taskIndex: index,
    author: wallet, fingerprint, salt, body, created: Date.now() });
  return { id, fingerprint };
}

async function publish(db: Db, ledger: Chain, row: Row, wallet: Address) {
  const input = payload.parse(JSON.parse(row.body));
  const campaign = asAddress(row.campaign);
  const data = await ledger.campaign(campaign);
  if (!data) throw new RequestError(409, "Awaiting on-chain finality");
  let matches = false;
  if (input.kind === "campaign") {
    matches = data.owner === wallet && data.mint === input.mint && data.reward === input.reward &&
      data.taskCount === input.prompts.length && data.campaignId === input.campaignId;
  } else {
    const { key, submission } = await loadSubmission(ledger, campaign, input.taskIndex);
    if (!submission) throw new RequestError(409, "Awaiting on-chain finality");
    if (input.kind === "answer") matches = submission.trainer === wallet && hex(submission.answerHash) === row.fingerprint;
    if (input.kind === "reason") matches = data.owner === wallet && submission.status === SubmissionStatus.RejectedByOrganization &&
      hex(submission.reasonHash) === row.fingerprint;
    if (input.kind === "review") {
      const review = await ledger.review(key, wallet);
      matches = !!review && review.approve === input.approve && review.rating === input.rating &&
        hex(review.noteHash) === row.fingerprint;
    }
  }
  if (!matches) throw new RequestError(409, "Awaiting finalized on-chain content that matches this draft");
  if (row.published !== null) return;
  try {
    const changed = await db.update(content).set({ published: Date.now() })
      .where(and(eq(content.id, row.id), isNull(content.published))).returning({ id: content.id });
    if (changed.length) return;
  } catch (error) {
    const existing = await publishedContent(db, row.kind, row.account);
    if (existing && existing.id !== row.id) {
      throw new RequestError(409, "Different content is already published for this account");
    }
    throw error;
  }
  if ((await getDraft(db, row.id, wallet)).published === null) throw new RequestError(409, "Retry content confirmation");
}

async function buildDraft(ledger: Chain, row: Row, wallet: Address) {
  const input = payload.parse(JSON.parse(row.body));
  const campaign = asAddress(row.campaign);
  const signer = createNoopSigner(wallet);
  const fingerprint = unhex(row.fingerprint);
  if (input.kind === "campaign") {
    return getCreateCampaignInstruction({
      owner: signer, campaign, config: await configPda(), mint: input.mint,
      escrow: await ata(campaign, input.mint), ownerToken: await ata(wallet, input.mint),
      campaignId: input.campaignId, trainerReward: input.reward, taskCount: input.prompts.length,
    });
  }
  const { key: submission } = await loadSubmission(ledger, campaign, input.taskIndex);
  if (input.kind === "answer") return getSubmitAnswerInstruction({
    trainer: signer, campaign, trainerAccess: await trainerAccessPda(campaign, wallet), submission, taskIndex: input.taskIndex, answerHash: fingerprint,
  });
  if (input.kind === "reason") return getRejectSubmissionInstruction({
    owner: signer, campaign, submission, reasonHash: fingerprint,
  });
  return getSubmitReviewInstruction({ reviewer: signer, campaign, submission,
    reviewerProfile: await reviewerPda(wallet), review: await reviewPda(submission, wallet),
    approve: input.approve, rating: input.rating, noteHash: fingerprint });
}

type Action = Extract<z.output<typeof requestSchema>, { op: "build" }>["action"];
async function buildAction(db: Db, ledger: Chain, wallet: Address, action: Action): Promise<Instruction[]> {
  const signer = createNoopSigner(wallet);
  if (action.kind === "draft") return [await buildDraft(ledger, await getDraft(db, action.id, wallet), wallet)];
  if (action.kind === "setup") return [getInitializeConfigInstruction({
    admin: signer, config: await configPda(), programData: await programDataPda(), trainerBps: 4_000, reviewerBps: 3_000,
    treasuryBps: 1_500, buybackBps: 1_500, approvalWindowSecs: APPROVAL_WINDOW,
    treasuryWallet: action.treasury, buybackWallet: action.buyback,
  })];
  if (action.kind === "rotatePayees") {
    if ((await ledger.config())?.admin !== wallet) throw new RequestError(403, "Connect the admin wallet");
    return [getRotateConfigInstruction({ admin: signer, newAdmin: signer, config: await configPda(),
      treasuryWallet: action.treasury, buybackWallet: action.buyback })];
  }
  if (action.kind === "approve" || action.kind === "revokeReviewer") {
    const config = await ledger.config();
    if (config?.admin !== wallet) throw new RequestError(403, "Connect the admin wallet");
    if (action.kind === "revokeReviewer") return [getRevokeReviewerInstruction({ admin: signer,
      config: await configPda(), reviewerProfile: await reviewerPda(action.reviewer) })];
    return [getApproveReviewerInstruction({ admin: signer, config: await configPda(),
      reviewer: action.reviewer, reviewerProfile: await reviewerPda(action.reviewer) })];
  }
  const campaign = action.campaign;
  const data = await loadCampaign(ledger, campaign);
  if (action.kind === "approveTrainer" || action.kind === "revokeTrainer") {
    ownerOnly(data, wallet);
    const trainerAccess = await trainerAccessPda(campaign, action.trainer);
    return [action.kind === "approveTrainer"
      ? getApproveTrainerInstruction({ owner: signer, campaign, trainer: action.trainer, trainerAccess })
      : getRevokeTrainerInstruction({ owner: signer, campaign, trainerAccess })];
  }
  const common = { campaign, escrow: await ata(campaign, data.mint) };
  if (action.kind === "close") {
    ownerOnly(data, wallet);
    return [getCloseCampaignInstruction({ owner: signer, campaign })];
  }
  if (action.kind === "withdraw") {
    ownerOnly(data, wallet);
    return [await ensureAta(signer, wallet, data.mint), getWithdrawReleasedInstruction({
      ...common, owner: signer, ownerToken: await ata(wallet, data.mint),
    })];
  }
  const { key: submission, submission: current } = await loadSubmission(ledger, campaign, action.taskIndex);
  if (!current) throw new RequestError(404, "Submission is not finalized");
  if (action.kind === "expire") return [getExpireSubmissionInstruction({ caller: signer, campaign, submission })];
  if (action.kind === "claim") {
    return [await ensureAta(signer, wallet, data.mint), getClaimReviewFeeInstruction({
      ...common, submission, reviewer: signer, review: await reviewPda(submission, wallet),
      reviewerToken: await ata(wallet, data.mint),
    })];
  }
  const config = await ledger.config();
  if (!config) throw new RequestError(409, "The program has no finalized configuration");
  const payees = [current.trainer, config.treasuryWallet, config.buybackWallet];
  return [
    ...await Promise.all([...new Set(payees)].map(payee => ensureAta(signer, payee, data.mint))),
    getSettleSubmissionInstruction({ ...common, submission, caller: signer, config: await configPda(),
      trainerToken: await ata(current.trainer, data.mint), treasuryToken: await ata(config.treasuryWallet, data.mint),
      buybackToken: await ata(config.buybackWallet, data.mint) }),
  ];
}

function parsedBody(row: Row) {
  return JSON.parse(row.body) as { body: string };
}

const progressLabels = ["awaitingReview", "accepted", "rejectedByReviewers", "rejectedByOrganization", "settled", "expired"] as const;
function campaignProgress(submissions: (Submission | null)[]) {
  const progress = { total: submissions.length, unsubmitted: 0, awaitingReview: 0, accepted: 0,
    rejectedByReviewers: 0, rejectedByOrganization: 0, settled: 0, expired: 0 };
  for (const submission of submissions) {
    if (submission) progress[progressLabels[submission.status]]++;
    else progress.unsubmitted++;
  }
  return progress;
}

async function exportLabels(db: Db, ledger: Chain, wallet: Address, campaign: string | null) {
  if (!campaign) throw new RequestError(400, "Select a campaign to export");
  const published = await publishedContent(db, "campaign", campaign);
  if (!published) throw new RequestError(404, "Campaign was not found");
  const { key, data, metadata } = await loadPublishedCampaign(ledger, published);
  ownerOnly(data, wallet);
  const keys = await Promise.all(metadata.prompts.map((_, index) => submissionPda(key, index)));
  const [submissions, rows] = await Promise.all([
    ledger.submissions(keys, key), db.select().from(content).where(and(eq(content.campaign, key),
      eq(content.kind, "answer"), isNotNull(content.published))),
  ]);
  const answers = new Map(rows.map(row => [row.account, row]));
  const lines = await Promise.all(submissions.map(async (submission, index) => {
    if (submission?.status !== SubmissionStatus.Settled) return null;
    const answer = answers.get(keys[index]);
    const fingerprint = hex(submission.answerHash);
    if (!answer || answer.taskIndex !== index || answer.author !== submission.trainer ||
        answer.fingerprint !== fingerprint || await contentHash(answer.salt, answer.body) !== fingerprint) return null;
    return stringify({ campaign: key, taskIndex: index, prompt: metadata.prompts[index],
      submission: keys[index], answerFingerprint: fingerprint, answer: parsedBody(answer).body });
  }));
  const exported = lines.filter(line => line !== null);
  const settled = submissions.filter(submission => submission?.status === SubmissionStatus.Settled).length;
  return new Response(exported.length ? exported.join("\n") + "\n" : "", {
    headers: { ...privateHeaders, "Content-Type": "application/x-ndjson; charset=utf-8",
      "Content-Disposition": `attachment; filename="labelvault-${key}.jsonl"`,
      "X-LabelVault-Settled-Count": String(settled), "X-LabelVault-Exported-Count": String(exported.length) },
  });
}

async function getTask(ledger: Chain, rows: Row[], wallet: Address,
  data: Campaign, campaign: Address, reviewer: boolean, index: number, current: Submission | null) {
  if (!current) return null;
  const key = await submissionPda(campaign, index);
  const owner = wallet === data.owner;
  const trainer = wallet === current.trainer;
  const personalReview = await ledger.review(key, wallet);
  const answer = rows.find(row => row.kind === "answer" && row.taskIndex === index &&
    row.author === current.trainer && row.fingerprint === hex(current.answerHash));
  const pending = current.status === SubmissionStatus.AwaitingReview;
  const canReview = BigInt(Math.floor(Date.now() / 1000)) < current.windowEnd && !!answer && reviewer && !owner && !trainer && !personalReview && pending;
  const visible = visibleAnswer(answer ? parsedBody(answer).body : undefined, current.status, { trainer, owner, canReview });
  const notes = trainer && !pending
    ? await Promise.all(rows.filter(row => row.kind === "review" && row.taskIndex === index).map(async row => {
        const review = await ledger.review(key, asAddress(row.author));
        return review && hex(review.noteHash) === row.fingerprint
          ? { body: parsedBody(row).body, approve: review.approve, rating: review.rating } : null;
      })) : [];
  const reason = (trainer || owner) && current.status === SubmissionStatus.RejectedByOrganization
    ? rows.find(row => row.kind === "reason" && row.taskIndex === index &&
      row.author === data.owner && row.fingerprint === hex(current.reasonHash)) : undefined;
  const matches = personalReview && personalReview.approve === (current.status !== SubmissionStatus.RejectedByReviewers);
  return {
    key, index, status: current.status, windowEnd: current.windowEnd, trainer: current.trainer,
    visible, fingerprint: hex(current.answerHash),
    canReview, canClaim: current.status === SubmissionStatus.Settled && !!matches && !personalReview?.feeClaimed,
    claimed: personalReview?.feeClaimed ?? false, notes: notes.filter(Boolean),
    reason: reason ? parsedBody(reason).body : null, queuedAt: answer?.published ?? null,
  };
}

export async function GET(request: Request) {
  try {
    const db = getDb();
    const wallet = await currentWallet(request, db);
    const url = new URL(request.url);
    const exportFormat = url.searchParams.get("export");
    if (exportFormat !== null && !wallet) throw new RequestError(401, "Sign in with your wallet");
    const identity = { program: LABELVAULT_PROGRAM_ADDRESS, mint: env.LABELVAULT_MINT || null };
    if (!wallet) return response({ ...identity, wallet: null });
    const rpc = await needsRpc();
    const ledger = chain(rpc);
    const selection = url.searchParams.get("campaign");
    if (exportFormat !== null) {
      if (exportFormat !== "jsonl") throw new RequestError(400, "Export format must be jsonl");
      return await exportLabels(db, ledger, wallet, selection);
    }
    const selectedIndex = url.searchParams.get("task");
    const [config, reviewer, published, drafts] = await Promise.all([
      ledger.config(), ledger.reviewer(wallet),
      db.select().from(content).where(and(eq(content.kind, "campaign"), isNotNull(content.published)))
        .orderBy(desc(content.published)).limit(100),
      db.select({ id: content.id, kind: content.kind, campaign: content.campaign, taskIndex: content.taskIndex })
        .from(content).where(and(eq(content.author, wallet), isNull(content.published)))
        .orderBy(desc(content.created)).limit(20),
    ]);
    const admin = config?.admin === wallet;
    const cursor = url.searchParams.get("requestAfter");
    const requests = admin ? await db.select().from(reviewerRequests)
      .where(cursor ? sql`${reviewerRequests.wallet} > ${walletAddress.parse(cursor)}` : undefined)
      .orderBy(asc(reviewerRequests.wallet)).limit(51) : [];
    const nextRequestCursor = requests.length > 50 ? requests[49].wallet : null;
    const pendingRequests = [];
    for (const item of requests.slice(0, 50)) {
      if (!await ledger.reviewer(asAddress(item.wallet))) pendingRequests.push(item);
      else await db.delete(reviewerRequests).where(eq(reviewerRequests.wallet, item.wallet));
    }
    const campaigns = published.map(row => ({ address: row.account, title: JSON.parse(row.body).title, owner: row.author }));
    const selected = selection
      ? published.find(row => row.account === selection) ?? await publishedContent(db, "campaign", selection)
      : undefined;
    let detail = null;
    if (selection && !selected) throw new RequestError(404, "Campaign was not found");
    if (selected) {
      const { key, data, metadata } = await loadPublishedCampaign(ledger, selected);
      const keys = await Promise.all(metadata.prompts.map((_, index) => submissionPda(key, index)));
      const [submissions, token, rows] = await Promise.all([
        ledger.submissions(keys, key), fetchMaybeToken(rpc, await ata(key, data.mint), { commitment: "finalized" }),
        db.select().from(content).where(and(eq(content.campaign, key), isNotNull(content.published))),
      ]);
      const statuses = submissions.map((submission, index) => ({
        key: keys[index], index, status: submission?.status ?? null, self: submission?.trainer === wallet,
      }));
      const index = selectedIndex === null ? null : taskIndex.parse(Number(selectedIndex));
      if (index !== null && index >= data.taskCount) throw new RequestError(404, "Task was not found");
      let nextReview = null;
      if (reviewer && data.owner !== wallet) {
        const candidates = rows.flatMap(row => {
          const index = row.taskIndex;
          if (row.kind !== "answer" || index === null) return [];
          const submission = submissions[index];
          if (submission?.status !== SubmissionStatus.AwaitingReview || submission.trainer === wallet ||
              row.author !== submission.trainer || row.fingerprint !== hex(submission.answerHash)) return [];
          return [{ index, published: row.published ?? 0 }];
        }).sort((a, b) => a.published - b.published || a.index - b.index);
        const next = await ledger.firstUnreviewed(candidates.map(({ index }) => keys[index]), wallet);
        nextReview = candidates[next]?.index ?? null;
      }
      const task = index === null ? null : await getTask(ledger, rows, wallet, data, key, reviewer, index, submissions[index]);
      detail = { ...data, address: key, title: metadata.title, prompts: metadata.prompts, vault: token.exists ? token.data.amount : null,
        statuses, progress: campaignProgress(submissions), task, nextReview, trainerApproved: await ledger.trainerAccess(key, wallet) };
    }
    return response({ ...identity, wallet, admin, reviewer, config, campaigns, detail, pendingRequests, nextRequestCursor, drafts });
  } catch (error) {
    if (error instanceof CapacityError) return response({ error: error.message }, 429, { "Retry-After": "60" });
    if (error instanceof RequestError) return response({ error: error.message }, error.status);
    if (error instanceof z.ZodError) return response({ error: "Invalid task selection" }, 400);
    console.error("Vault read failed", error instanceof Error ? error.name : "unknown");
    return response({ error: "Chain or storage is unavailable. Retry to refresh verified data." }, 503);
  }
}

export async function POST(request: Request) {
  try {
    // Next.js normalizes loopback URLs to localhost. Match the browser's exact host and port.
    const url = new URL(request.url);
    const origin = `${url.protocol}//${request.headers.get("Host") ?? url.host}`;
    if (request.headers.get("Origin") !== origin) throw new RequestError(403, "Invalid request origin");
    if (!request.headers.get("Content-Type")?.startsWith("application/json")) throw new RequestError(415, "Expected JSON");
    const reader = request.body?.getReader();
    const chunks: Uint8Array[] = [];
    let size = 0;
    if (reader) {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        size += value.byteLength;
        if (size > 450_000) { await reader.cancel(); throw new RequestError(413, "Request is too large"); }
        chunks.push(value);
      }
    }
    const buffer = new Uint8Array(size);
    let offset = 0;
    for (const chunk of chunks) { buffer.set(chunk, offset); offset += chunk.byteLength; }
    const raw = new TextDecoder().decode(buffer);
    const input = requestSchema.parse(JSON.parse(raw));
    const db = getDb();
    await rateLimit(db, "global-write", 600, 60_000);
    await cleanup(db);
    if (input.op === "challenge") {
      const id = crypto.randomUUID();
      const issued = Date.now();
      const expires = issued + CHALLENGE_AGE;
      const message = `${new URL(origin).host} wants you to sign in with your Solana account:
${input.wallet}

Sign in to LabelVault.

URI: ${origin}
Version: 1
Nonce: ${id.replaceAll("-", "")}
Issued At: ${new Date(issued).toISOString()}
Expiration Time: ${new Date(expires).toISOString()}`;
      await rateLimit(db, "challenge:" + input.wallet, 5, CHALLENGE_AGE);
      const inserted = await db.all(sql`INSERT INTO wallet_challenges (id, wallet, message, expires)
        SELECT ${id}, ${input.wallet}, ${message}, ${expires}
        WHERE (SELECT count(*) FROM wallet_challenges) < 500
        AND (SELECT count(*) FROM wallet_challenges WHERE wallet = ${input.wallet}) < 3 RETURNING id`);
      if (!inserted.length) throw new CapacityError("Sign-in challenge capacity reached. Retry after five minutes.");
      return response({ id, message });
    }
    if (input.op === "signIn") {
      const [challenge] = await db.select().from(challenges).where(eq(challenges.id, input.id));
      if (!challenge || challenge.expires <= Date.now() || !challenge.message.includes(`\nURI: ${origin}\n`)) throw new RequestError(401, "Sign-in challenge expired");
      const key = await crypto.subtle.importKey("raw", Uint8Array.from(getAddressEncoder().encode(asAddress(challenge.wallet))),
        { name: "Ed25519" }, false, ["verify"]);
      const signature = fromBase64(input.signature);
      if (signature.length !== 64 || !await crypto.subtle.verify("Ed25519", key, signature, encoder.encode(challenge.message))) {
        throw new RequestError(401, "Wallet signature did not match the challenge");
      }
      const consumed = await db.delete(challenges).where(eq(challenges.id, input.id)).returning();
      if (!consumed.length || consumed[0].expires <= Date.now()) throw new RequestError(401, "Sign-in challenge was already used or expired");
      const token = bytes();
      const now = Date.now();
      const old = sessionToken(request);
      await db.delete(sessions).where(lt(sessions.expires, now));
      if (old) await db.delete(sessions).where(eq(sessions.digest, await hashText(old)));
      const inserted = await db.all(sql`INSERT INTO wallet_sessions (digest, wallet, expires)
        SELECT ${await hashText(token)}, ${challenge.wallet}, ${now + SESSION_AGE * 1000}
        WHERE (SELECT count(*) FROM wallet_sessions) < 1000 RETURNING digest`);
      if (!inserted.length) throw new CapacityError("Session capacity reached. Retry later.");
      return response({ wallet: challenge.wallet }, 200, { "Set-Cookie": cookie(request, token, SESSION_AGE) });
    }
    const wallet = await currentWallet(request, db);
    if (!wallet) throw new RequestError(401, "Sign in with your wallet");
    if (input.op === "signOut") {
      await db.delete(sessions).where(eq(sessions.digest, await hashText(sessionToken(request)!)));
      return response({}, 200, { "Set-Cookie": cookie(request, "", 0) });
    }
    if (input.op === "discardDraft") {
      await db.delete(content).where(and(eq(content.id, input.id), eq(content.author, wallet), isNull(content.published)));
      return response({ discarded: true });
    }
    await rateLimit(db, "wallet:" + wallet, 60, 60_000);
    const rpc = await needsRpc();
    if (input.op === "dismissReviewRequest") {
      if ((await chain(rpc).config())?.admin !== wallet) throw new RequestError(403, "Connect the admin wallet");
      await db.delete(reviewerRequests).where(eq(reviewerRequests.wallet, input.wallet));
      return response({ dismissed: true });
    }
    if (input.op === "transactionStatus") {
      const { value: [status] } = await rpc.getSignatureStatuses([signature(input.signature)], { searchTransactionHistory: true }).send();
      return response({ status: status?.err ? "failed" : status?.confirmationStatus === "finalized" ? "finalized" : "pending" });
    }
    const ledger = chain(rpc);
    if (input.op === "previewCampaign") {
      const campaign = input.payload.dataset ? normalizeCampaign({ ...input.payload, dataset: input.payload.dataset }) : input.payload;
      return response(await quoteCampaign(rpc, ledger, campaign));
    }
    if (input.op === "stage") {
      if (input.payload.kind !== "campaign" || !input.payload.dataset) {
        return response(await stage(db, ledger, wallet, input.payload));
      }
      const campaign = normalizeCampaign({ ...input.payload, dataset: input.payload.dataset });
      const quote = await quoteCampaign(rpc, ledger, campaign);
      return response({ ...await stage(db, ledger, wallet, campaign), quote });
    }
    if (input.op === "publish") {
      await publish(db, ledger, await getDraft(db, input.id, wallet), wallet);
      return response({ published: true });
    }
    if (input.op === "requestReviewAccess") {
      const inserted = await db.all(sql`INSERT INTO reviewer_requests (wallet, created)
        SELECT ${wallet}, ${Date.now()} WHERE (SELECT count(*) FROM reviewer_requests) < 500
        ON CONFLICT(wallet) DO UPDATE SET created = reviewer_requests.created RETURNING wallet`);
      if (!inserted.length) throw new CapacityError("Reviewer request queue is full. Retry after it is processed.");
      return response({ requested: true });
    }
    const instructions = await buildAction(db, ledger, wallet, input.action);
    return response({ transaction: await unsignedTransaction(rpc, wallet, instructions, input.version) });
  } catch (error) {
    if (error instanceof CapacityError) return response({ error: error.message }, 429, { "Retry-After": "60" });
    if (error instanceof RequestError) return response({ error: error.message }, error.status);
    if (error instanceof DatasetError) return response({ error: error.message, issues: error.issues }, 422);
    if (error instanceof SyntaxError || error instanceof z.ZodError) return response({ error: "Check the submitted fields and try again" }, 400);
    console.error("Vault write failed", error instanceof Error ? error.name : "unknown");
    return response({ error: "The request could not be completed. Verify account balances and try again." }, 503);
  }
}
