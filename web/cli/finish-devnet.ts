// Session 2 of the devnet demo, run after the approval window: settle, claim review fees,
// export settled labels, close and withdraw, then check escrow accounting. Every step is
// chosen from finalized chain state, so rerunning resumes where an earlier run stopped.
import { requireDeployedBuild } from "./program-release";
import assert from "node:assert/strict";
import { writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Instruction, KeyPairSigner } from "@solana/kit";
import { fixture, loadSigner, log } from "./fixture";
import { loadIdentities } from "./identity";
import { assertSameIdentities, demoStatePath, lockDemoState, readState, recorder, writeState } from "./demo-state";
import { expectedEscrow, planFinish, verifyExport, type CampaignView, type ChainSubmission, type ExportRow } from "./finish-plan";
import { assertSitePinned, siteClient } from "./site-client";
import { DEVNET_RPC, ata, ensureAta, hex, rpcFor } from "../shared/chain";
import { verifyDevnetRpc } from "../shared/network";
import { CampaignStatus, LABELVAULT_PROGRAM_ADDRESS } from "../shared/generated";

const rpcUrl = process.env.LABELVAULT_DEVNET_RPC ?? DEVNET_RPC;
const rpc = rpcFor(rpcUrl);
await verifyDevnetRpc(rpc);
await requireDeployedBuild(rpc);
const statePath = demoStatePath();
await lockDemoState(statePath);
const state = await readState(statePath);
if (!state?.campaign) throw new Error(`${statePath} has no session-1 campaign; run npm run seed:devnet first`);
const demo = state.campaign;
const payer = await loadSigner(process.env.LABELVAULT_KEYPAIR ?? join(homedir(), ".config/solana/id.json"));
const identityDir = process.env.LABELVAULT_IDENTITY_DIR;
if (!identityDir) throw new Error("Set LABELVAULT_IDENTITY_DIR to the directory session 1 used");
const ids = await loadIdentities(identityDir, { exclude: [payer.address] });
const reviewers = ids.reviewers;
assertSameIdentities(state, { admin: payer.address, mint: ids.mint.address, trainer: ids.trainer.address,
  reviewers: reviewers.map(r => r.address) });
const site = process.env.LABELVAULT_SITE ?? state.site;
assert.equal(site, state.site, "Resume with the site recorded in the demo state");
if (site) await assertSitePinned(site, rpc, { program: LABELVAULT_PROGRAM_ADDRESS, mint: state.mint });

const record = recorder(statePath, state, 2);
const f = await fixture(rpcUrl, payer, { owner: payer, caller: payer, trainer: ids.trainer,
  reviewers: [...reviewers], mint: ids.mint, onTransaction: record });
const config = await f.ledger.config();
assert(config, "The devnet config is missing");
assert.equal(config.treasuryWallet, state.treasury, "Config treasury differs from the demo state");
assert.equal(config.buybackWallet, state.buyback, "Config buyback differs from the demo state");
const c = await f.open(BigInt(demo.campaignId), demo.taskCount);
assert.equal(c.campaign, demo.address, "Campaign PDA differs from the demo state");

const apis = site ? { owner: siteClient(site, rpc), reviewers: reviewers.map(() => siteClient(site, rpc)) } : null;
if (apis) {
  await apis.owner.signIn(payer);
  for (const [i, api] of apis.reviewers.entries()) await api.signIn(reviewers[i]);
}
type Api = ReturnType<typeof siteClient>;
/** Hosted runs go through the API's transaction builder; CLI-only runs build instructions locally. */
async function act(label: string, signer: KeyPairSigner, api: Api | undefined, action: object, build: () => Promise<Instruction[]>) {
  if (!api) return f.transact(signer, label, await build());
  const signature = await api.sign(signer, action, await build());
  await record(label, signature);
  log({ transaction: label, signature });
  return signature;
}

async function view() {
  const [data, raw, now] = await Promise.all([c.data(), c.submissions(), f.clock()]);
  const submissions: ChainSubmission[] = raw.map(s => s && { taskIndex: s.taskIndex, status: s.status,
    windowEnd: s.windowEnd, trainer: s.trainer, answerHash: hex(s.answerHash) });
  const reviews = await Promise.all(c.keys.map(async (key, i) => raw[i]
    ? (await Promise.all(reviewers.map(r => f.ledger.review(key, r.address))))
      .map(r => r && { approve: r.approve, feeClaimed: r.feeClaimed })
    : []));
  const campaign: CampaignView = { open: data.status === CampaignStatus.Open, released: data.released, price: data.price,
    reviewFee: data.reviewFee, reward: data.reward, treasuryShare: data.treasuryShare, buybackShare: data.buybackShare };
  return { submissions, reviews, campaign, now };
}

const target = { campaign: c.campaign };
let current = await view();
let plan = planFinish(current.submissions, current.reviews, current.now);
for (const taskIndex of plan.expire) {
  await act(`Expire unreviewed task ${taskIndex}`, payer, apis?.owner, { kind: "expire", ...target, taskIndex }, async () => [c.expire(taskIndex, payer)]);
}
for (const taskIndex of plan.settle) {
  assert.equal(current.submissions[taskIndex]?.trainer, ids.trainer.address, `Task ${taskIndex} was submitted by another trainer`);
  await act(`Settle task ${taskIndex}`, payer, apis?.owner, { kind: "settle", ...target, taskIndex }, () => c.settle(taskIndex));
}
for (const { taskIndex, reviewer } of plan.claim) {
  await act(`Claim review fee: task ${taskIndex}, reviewer-${reviewer + 1}`, reviewers[reviewer], apis?.reviewers[reviewer],
    { kind: "claim", ...target, taskIndex }, () => c.claim(taskIndex, reviewers[reviewer]));
}
current = await view();
plan = planFinish(current.submissions, current.reviews, current.now);

let exported: { settled: number; exported: number; problems: string[]; file: string } | null = null;
if (apis) {
  const result = await apis.owner.exportLabels(`?campaign=${c.campaign}&export=jsonl`) as
    { settled: number; exported: number; rows: ExportRow[] };
  const file = statePath.replace(/\.json$/, "") + "-export.jsonl";
  await writeFile(file, result.rows.map(row => JSON.stringify(row)).join("\n") + (result.rows.length ? "\n" : ""));
  const problems = verifyExport({ campaign: c.campaign, keys: c.keys, submissions: current.submissions,
    answers: new Map(demo.submissions.map(s => [s.taskIndex, s.answer])), export: result });
  exported = { settled: result.settled, exported: result.exported, problems, file };
}

let closed = !current.campaign.open;
if (exported?.problems.length) throw new Error(`Export verification failed: ${exported.problems.join(", ")}`);
if (plan.cleanupReady) {
  if (!closed) await act("Close campaign and release unsubmitted tasks", payer, apis?.owner, { kind: "close", ...target }, async () => [c.close()]);
  closed = true;
  if ((await c.data()).released > 0n) {
    await act("Withdraw released funds", payer, apis?.owner, { kind: "withdraw", ...target }, async () => [await ensureAta(payer, payer.address, f.mint), c.withdraw()]);
  }
  current = await view();
}

const escrow = await f.balance(c.escrow);
const expected = expectedEscrow(current.campaign, current.submissions, current.reviews);
const balances = Object.fromEntries(await Promise.all(([
  ["trainer", ids.trainer.address], ["treasury", config.treasuryWallet], ["buyback", config.buybackWallet],
  ...reviewers.map((r, i) => [`reviewer-${i + 1}`, r.address] as const),
] as const).map(async ([name, wallet]) => [name, (await f.balance(await ata(wallet, f.mint))).toString()])));
const complete = plan.cleanupReady && closed && current.campaign.released === 0n && escrow === expected &&
  (!exported || exported.problems.length === 0);
state.finish = {
  at: new Date().toISOString(), chainTime: current.now.toString(), complete,
  waiting: plan.waiting.map(w => ({ taskIndex: w.taskIndex, settlesAfter: new Date(Number(w.windowEnd) * 1000).toISOString(),
    secondsLeft: w.secondsLeft.toString() })),
  awaitingReview: plan.awaitingReview,
  progress: current.submissions.map(s => s?.status ?? null),
  export: exported, closed,
  accounting: { escrow: escrow.toString(), expected: expected.toString(), surplus: (escrow - expected).toString() },
  balances,
};
await writeState(statePath, state);
log({ state: statePath, ...state.finish });
assert(escrow >= expected, `REQ-58 escrow ${escrow} is below the ${expected} still owed`);
assert(!exported || exported.problems.length === 0, `Export verification failed: ${exported?.problems.join("; ")}`);
if (plan.waiting.length) log({ resume: "Some tasks are still inside the approval window; rerun npm run finish:devnet after the times above" });
