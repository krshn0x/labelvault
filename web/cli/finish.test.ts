import assert from "node:assert/strict";
import test from "node:test";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SubmissionStatus as Status } from "../shared/generated";
import { expectedEscrow, planFinish, verifyExport, type ChainReview, type ChainSubmission } from "./finish-plan";
import { DemoStateError, assertPublic, assertSameIdentities, readState, recorder, writeState, type DemoState } from "./demo-state";

const TRAINER = "Trainer1111111111111111111111111111111111";
const sub = (taskIndex: number, status: Status, windowEnd = 1_000n): ChainSubmission =>
  ({ taskIndex, status, windowEnd, trainer: TRAINER, answerHash: `${taskIndex}`.padStart(64, "a") });
const review = (approve: boolean, feeClaimed = false): ChainReview => ({ approve, feeClaimed });
// The same numbers as the local rehearsal: 4,000/3,000/1,500/1,500 bps and a 1,000,000 reward.
const campaign = { open: true, released: 0n, price: 2_500_000n, reviewFee: 250_000n,
  reward: 1_000_000n, treasuryShare: 375_000n, buybackShare: 375_000n };

test("session 2 settles only expired acceptances and claims only matching, unclaimed fees", () => {
  const submissions = [
    sub(0, Status.Accepted, 900n),             // window passed
    sub(1, Status.Accepted, 1_200n),           // still inside the window
    sub(2, Status.RejectedByOrganization),     // split review, tiebreak, owner rejection
    sub(3, Status.RejectedByReviewers),
    sub(4, Status.Settled),
    sub(5, Status.AwaitingReview, 5000n),
    null,
  ];
  const reviews = [
    [review(true), review(true), null],
    [review(true), review(true, true), null],
    [review(true), review(false), review(true)],
    [review(false), review(false, true), null],
    [review(true, true), review(true, true), null],
    [review(true), null, null],
    [],
  ];
  const plan = planFinish(submissions, reviews, 1_000n);
  assert.deepEqual(plan.settle, [0]);
  assert.deepEqual(plan.waiting, [{ taskIndex: 1, windowEnd: 1_200n, secondsLeft: 200n }]);
  assert.deepEqual(plan.awaitingReview, [5]);
  assert.deepEqual(plan.claim, [
    { taskIndex: 0, reviewer: 0 }, { taskIndex: 0, reviewer: 1 },
  ]);
  assert.equal(plan.cleanupReady, false);
});

test("a rerun after every action finished plans nothing and allows cleanup", () => {
  const submissions = [sub(0, Status.Settled), sub(1, Status.RejectedByOrganization), null];
  const reviews = [[review(true, true), review(true, true)], [review(true, true), review(false), review(true, true)], []];
  assert.deepEqual(planFinish(submissions, reviews, 5_000n),
    { expire: [], settle: [], claim: [], waiting: [], awaitingReview: [], cleanupReady: true });
});

test("unreviewed submissions expire at their deadline without refunding finalized tasks", () => {
  const plan = planFinish([sub(0, Status.AwaitingReview, 1000n), sub(1, Status.AwaitingReview, 1001n),
    sub(2, Status.Expired)], [], 1000n);
  assert.deepEqual(plan.expire, [0]);
  assert.deepEqual(plan.awaitingReview, [1]);
  assert.equal(plan.cleanupReady, false);
});

test("expected escrow matches the program's release rules", () => {
  // Deposit 3 × 2,500,000. Task 0 accepted; task 2 accepted then owner-rejected, one fee claimed.
  const submissions = [sub(0, Status.Accepted), null, sub(2, Status.RejectedByOrganization)];
  const reviews = [[review(true), review(true)], [], [review(true, true), review(false), review(true)]];
  const released = 250_000n + 2_500_000n;
  assert.equal(expectedEscrow({ ...campaign, released }, submissions, reviews), 7_500_000n);
  // After settling task 0, claiming every fee, closing and withdrawing, nothing is owed.
  const done = [sub(0, Status.Settled), null, sub(2, Status.RejectedByOrganization)];
  const claimed = [[review(true, true), review(true, true)], [], [review(true, true), review(false), review(true, true)]];
  assert.equal(expectedEscrow({ ...campaign, open: false, released: 0n }, done, claimed), 0n);
  assert.equal(expectedEscrow({ ...campaign, released: 0n }, [sub(0, Status.AwaitingReview), null], [[review(true)], []]), 5_000_000n);
});

test("export verification accepts only settled rows that match chain and submitted answers", () => {
  const keys = ["Sub0", "Sub1", "Sub2"];
  const submissions = [sub(0, Status.Settled), sub(1, Status.RejectedByOrganization), sub(2, Status.Accepted)];
  const row = { campaign: "Camp", taskIndex: 0, prompt: "p", submission: "Sub0", answerFingerprint: submissions[0]!.answerHash, answer: "Positive." };
  const answers = new Map([[0, "Positive."], [1, "Rejected answer"]]);
  const check = (rows: typeof row[], settled = 1) =>
    verifyExport({ campaign: "Camp", keys, submissions, answers, export: { settled, exported: rows.length, rows } });
  assert.deepEqual(check([row]), []);
  assert.match(check([row, { ...row, taskIndex: 1, submission: "Sub1", answer: "Rejected answer" }]).join(), /task 1 is exported but not settled/);
  assert.match(check([{ ...row, taskIndex: 2, submission: "Sub2" }]).join(), /task 2 is exported but not settled/);
  assert.match(check([{ ...row, answerFingerprint: "f".repeat(64) }]).join(), /fingerprint differs/);
  assert.match(check([{ ...row, answer: "Edited" }]).join(), /answer differs/);
  assert.match(check([{ ...row, submission: "Sub1" }]).join(), /wrong submission address/);
  assert.match(check([]).join(), /settled task 0 is missing/);
  assert.match(check([row], 2).join(), /settled header 2 != chain 1/);
});

const state = (): DemoState => ({
  version: 1, network: "devnet", genesisHash: "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG", program: "Prog", config: "Cfg",
  admin: "Admin", treasury: "T", buyback: "B", windowSeconds: 259_200, mint: "Mint",
  identities: { trainer: "Trainer", reviewers: ["R1", "R2", "R3"] }, site: null,
  campaign: { address: "Camp", campaignId: "42", taskCount: 10, escrow: "Esc", submissions: [] },
  transactions: [], finish: null,
});

test("demo state persists each signature as it lands and resumes from disk", async () => {
  const dir = await mkdtemp(join(tmpdir(), "labelvault-state-"));
  try {
    const path = join(dir, "devnet.json");
    assert.equal(await readState(path), null);
    const original = state();
    const record = recorder(path, original, 2);
    await record("Settle task 0", "sig-one");
    const resumed = await readState(path);
    assert.deepEqual(resumed?.transactions.map(t => [t.session, t.label, t.signature]), [[2, "Settle task 0", "sig-one"]]);
    await record("Claim review fee", "sig-two");
    assert.equal((await readState(path))?.transactions.length, 2);
    await writeFile(path, JSON.stringify({ version: 1, network: "mainnet", transactions: [] }));
    await assert.rejects(readState(path), DemoStateError);
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("key-shaped data never reaches the public state file", async () => {
  const dir = await mkdtemp(join(tmpdir(), "labelvault-state-"));
  try {
    const path = join(dir, "devnet.json");
    const leaked = { ...state(), finish: { secret: Array.from({ length: 64 }, (_, i) => i) } };
    await assert.rejects(writeState(path, leaked), /state\.finish\.secret looks like key material/);
    await assert.rejects(readFile(path));
    assert.doesNotThrow(() => assertPublic({ signature: "5".repeat(88), counts: [1, 2, 3] }));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test("session 2 refuses identities that differ from session 1", () => {
  const same = { admin: "Admin", mint: "Mint", trainer: "Trainer", reviewers: ["R1", "R2", "R3"] };
  assert.doesNotThrow(() => assertSameIdentities(state(), same));
  assert.throws(() => assertSameIdentities(state(), { ...same, mint: "Other" }), /mint/);
  assert.throws(() => assertSameIdentities(state(), { ...same, reviewers: ["R1", "R3", "R2"] }), /reviewers/);
  assert.throws(() => assertSameIdentities(state(), { ...same, admin: "Else", trainer: "Else" }), /admin keypair, trainer/);
});

test("the hosted signer accepts only the local payer and exact instruction list", async () => {
  const { blockhash, generateKeyPairSigner, getBase64EncodedWireTransaction, lamports } = await import("@solana/kit");
  const { getTransferSolInstruction } = await import("@solana-program/system");
  const { campaignTransaction } = await import("../shared/chain");
  const { verifiedTransaction } = await import("./site-client");
  const payer = await generateKeyPairSigner();
  const recipient = await generateKeyPairSigner();
  const transfer = (amount: bigint) => getTransferSolInstruction({ source: payer, destination: recipient.address, amount: lamports(amount) });
  const lifetime = { blockhash: blockhash("11111111111111111111111111111111"), lastValidBlockHeight: 1n };
  const wire = getBase64EncodedWireTransaction(campaignTransaction(payer.address, [transfer(1n)], 0, lifetime));
  assert.doesNotThrow(() => verifiedTransaction(wire, payer.address, [transfer(1n)]));
  assert.throws(() => verifiedTransaction(wire, recipient.address, [transfer(1n)]));
  assert.throws(() => verifiedTransaction(wire, payer.address, [transfer(2n)]));
  assert.throws(() => verifiedTransaction(wire, payer.address, [transfer(1n), transfer(1n)]));
});
