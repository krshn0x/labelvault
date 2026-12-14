import assert from "node:assert/strict";
import { generateKeyPairSigner } from "@solana/kit";
import { getCreateAccountInstruction } from "@solana-program/system";
import { getInitializeMint2Instruction, getMintSize } from "@solana-program/token";
import { APPROVAL_WINDOW, asAddress, ata, ensureAta, hashText, hex } from "../shared/chain";
import { LABELVAULT_PROGRAM_ADDRESS, CampaignStatus, SubmissionStatus as Status } from "../shared/generated";
import { FEE, PAYOUT, PRICE, REWARD, SHARE, fixture, localTestPayer, log } from "./fixture";

const url = process.env.LABELVAULT_RPC ?? "http://127.0.0.1:18899";
const payer = await localTestPayer(url);
const f = await fixture(url, payer, { localRehearsal: true });
const { owner, trainer, caller, admin, reviewers: [r1, r2, r3], transact: tx } = f;
const config = await f.prepare(true);
const id = BigInt(Date.now()) * 1000n + BigInt(Math.floor(Math.random() * 900));
const demo = await f.open(id, 10);
const wrongMint = await generateKeyPairSigner();
const token2022 = asAddress("TokenzQdBNbLqP5VEhdkAS6EPFLC1PHnBqCXEpPxuEb");
const size = BigInt(getMintSize());
const rent = await f.rpc.getMinimumBalanceForRentExemption(size).send();
await tx(admin, "Create alternate Token-2022 mint for refusal test", [
  getCreateAccountInstruction({ payer: admin, newAccount: wrongMint, lamports: rent, space: size, programAddress: token2022 }),
  getInitializeMint2Instruction({ mint: wrongMint.address, decimals: 6, mintAuthority: admin.address, freezeAuthority: null }, { programAddress: token2022 }),
]);
await tx(owner, "REQ-14 reject Token-2022 mint", [demo.create(REWARD, 10, { mint: wrongMint.address })], { reject: /AccountOwnedByWrongProgram|UnsupportedToken/ });
await tx(owner, "REQ-10 insufficient deposit", [demo.create(REWARD, 13)], { reject: "InsufficientFunds" });
await tx(owner, "REQ-10 deposit overflow", [demo.create(2n ** 64n - 1n, 10)], { reject: "InsufficientFunds" });
await tx(owner, "REQ-11 zero reward", [demo.create(0n)], { reject: "ZeroReward" });
await tx(owner, "REQ-12 zero tasks", [demo.create(REWARD, 0)], { reject: "ZeroTasks" });
assert.equal(await f.ledger.campaign(demo.campaign), null);
assert.equal(await f.balance(demo.ownerToken), 30_000_000n);
await tx(admin, "Pre-create campaign escrow ATA", [await ensureAta(admin, demo.campaign, f.mint)]);
await tx(owner, "REQ-09 and REQ-13 fund ten tasks", [demo.create()]);
await tx(caller, "FYEO-05 unauthorized trainer cannot occupy a task", [await demo.submit(0, caller)], { reject: "AccountNotInitialized" });
await tx(owner, "Approve campaign trainer", [await demo.approveTrainer()]);
const funded = await demo.data();
assert.equal(funded.owner, owner.address);
assert.equal(funded.mint, f.mint);
assert.equal(funded.reward, REWARD);
assert.equal(funded.price, PRICE);
assert.equal(funded.approvalWindowSecs, APPROVAL_WINDOW);
assert.equal(funded.taskCount, 10);
assert.equal(funded.status, CampaignStatus.Open);
assert.equal(await f.balance(demo.ownerToken), 5_000_000n);
assert.equal(await f.balance(demo.escrow), 25_000_000n);
log({ checkpoint: "Funded", campaign: demo.campaign, mint: f.mint, escrow: demo.escrow, escrowBalance: await f.balance(demo.escrow) });

await tx(trainer, "REQ-17 task out of range", [await demo.submit(10)], { reject: "TaskOutOfRange" });
await tx(trainer, "REQ-15 submit synthetic answer", [await demo.submit(3)]);
const firstAnswer = (await demo.submissions())[3];
assert(firstAnswer);
assert.equal(firstAnswer.trainer, trainer.address);
assert.equal(firstAnswer.taskIndex, 3);
assert.equal(firstAnswer.status, Status.AwaitingReview);
assert.equal(hex(firstAnswer.answerHash), await hashText(`Synthetic answer ${id}/3`));
await tx(trainer, "REQ-16 duplicate submission", [await demo.submit(3)], { reject: /already in use|TaskAlreadySubmitted/i });
assert.deepEqual((await demo.submissions())[3], firstAnswer);
await tx(caller, "REQ-19 unapproved reviewer", [await demo.review(3, caller, true)], { reject: /AccountNotInitialized|NotApprovedReviewer/ });
await tx(trainer, "REQ-20 self-review", [await demo.review(3, trainer, true)], { reject: "CannotReviewOwnWork" });
for (const rating of [0, 6]) {
  await tx(r1, "REQ-22 invalid rating", [await demo.review(3, r1, true, rating)], { reject: "InvalidRating" });
}
await tx(owner, "REQ-34 owner cannot reject a pending task", [await demo.reject(3)], { reject: "NotAccepted" });
await tx(r1, "REQ-24 record first approving review", [await demo.review(3, r1, true)]);
const recorded = await f.ledger.review(demo.keys[3], r1.address);
assert(recorded);
assert.equal(recorded.approve, true);
assert.equal(recorded.rating, 4);
assert.equal(recorded.reviewer, r1.address);
assert.equal(hex(recorded.noteHash), await hashText(`Synthetic note ${id}/3/${r1.address}/true`));
await tx(r1, "REQ-21 duplicate review", [await demo.review(3, r1, false)], { reject: /already in use|AlreadyReviewed/i });
assert.deepEqual(await f.ledger.review(demo.keys[3], r1.address), recorded);
await tx(r1, "REQ-46 fee pending verdict", await demo.claim(3, r1), { reject: "VerdictPending" });
const before = await f.clock();
const acceptedSignature = await tx(r2, "REQ-25 and REQ-28 finalize two approvals", [await demo.review(3, r2, true)]);
const after = await f.clock();
const accepted = (await demo.submissions())[3];
assert(accepted && acceptedSignature);
assert.equal(accepted.status, Status.Accepted);
assert(accepted.windowEnd >= before + APPROVAL_WINDOW && accepted.windowEnd <= after + APPROVAL_WINDOW);
const approvalTx = await f.rpc.getTransaction(acceptedSignature, { commitment: "confirmed", maxSupportedTransactionVersion: 1, encoding: "json" }).send();
if (approvalTx?.blockTime) assert.equal(accepted.windowEnd, approvalTx.blockTime + APPROVAL_WINDOW);
assert.equal((await demo.data()).released, FEE);
await tx(r3, "REQ-23 no further review after verdict", [await demo.review(3, r3, true)], { reject: "VerdictFinal" });
await tx(caller, "REQ-31 non-owner rejection", [await demo.reject(3, caller)], { reject: "NotCampaignOwner" });
await tx(caller, "REQ-49 claim another reviewer's fee", await demo.claim(3, caller, r1), { reject: "NotReviewOwner" });
assert.equal((await f.ledger.review(demo.keys[3], r1.address))?.feeClaimed, false);
await tx(caller, "REQ-51 non-owner close", [demo.close(caller)], { reject: "NotCampaignOwner" });
await tx(caller, "REQ-55 non-owner withdrawal", [demo.withdraw(caller)], { reject: "NotCampaignOwner" });

await f.travel(accepted.windowEnd - 1n);
assert.equal(await f.clock(), accepted.windowEnd - 1n, "Surfpool clock must be exactly one second before expiry");
await tx(caller, "REQ-39 settlement one second early", await demo.settle(3), { reject: "WindowOpen" });
assert.equal(await f.balance(demo.escrow), 25_000_000n);
await f.travel(accepted.windowEnd);
assert.equal(await f.clock(), accepted.windowEnd, "Surfpool clock must be exactly at expiry");
await tx(owner, "REQ-33 owner rejection at exact deadline", [await demo.reject(3)], { reject: "WindowEnded" });
for (const [field, error] of [
  ["trainerToken", "WrongTrainerAccount"], ["treasuryToken", "WrongTreasuryAccount"], ["buybackToken", "WrongBuybackAccount"],
] as const) {
  await tx(caller, `REQ-42–44 wrong ${field}`, await demo.settle(3, { [field]: demo.ownerToken }), { reject: error });
  assert.equal(await f.balance(demo.escrow), 25_000_000n);
}
await tx(caller, "REQ-36–38 settle and pay trainer, treasury and buyback", await demo.settle(3));
assert.equal((await demo.submissions())[3]?.status, Status.Settled);
await tx(caller, "REQ-41 repeated settlement", await demo.settle(3), { reject: "AlreadySettled" });
for (const reviewer of [r1, r2]) await tx(reviewer, "REQ-45 claim matching review fee", await demo.claim(3, reviewer));
await tx(r1, "REQ-48 repeated fee claim", await demo.claim(3, r1), { reject: "AlreadyClaimed" });
const payouts = {
  trainer: await f.balance(await f.tokenAddress(trainer)),
  reviewer1: await f.balance(await f.tokenAddress(r1)),
  reviewer2: await f.balance(await f.tokenAddress(r2)),
  treasury: await f.balance(await ata(config.treasuryWallet, f.mint)),
  buyback: await f.balance(await ata(config.buybackWallet, f.mint)),
};
assert.deepEqual(payouts, { trainer: REWARD, reviewer1: FEE, reviewer2: FEE, treasury: SHARE, buyback: SHARE });
assert.equal(await f.balance(demo.escrow), 22_750_000n);
log({ checkpoint: "Paid", ...payouts, escrowBalance: await f.balance(demo.escrow) });

await tx(owner, "REQ-52 and REQ-53 close and release nine unsubmitted tasks", [demo.close()]);
assert.equal((await demo.data()).status, CampaignStatus.Closed);
assert.equal((await demo.data()).released, 22_750_000n);
await tx(owner, "REQ-54 repeat close", [demo.close()], { reject: "AlreadyClosed" });
await tx(trainer, "REQ-18 refuse new work after close", [await demo.submit(9)], { reject: "CampaignClosed" });
const oldOwner = await f.balance(demo.ownerToken);
await tx(owner, "REQ-56 withdraw released funds", [demo.withdraw()]);
assert.equal((await demo.data()).released, 0n);
assert.equal(await f.balance(demo.escrow), 0n);
assert.equal(await f.balance(demo.ownerToken) - oldOwner, 22_750_000n);
await tx(owner, "REQ-57 repeat withdrawal", [demo.withdraw()], { reject: "NothingToWithdraw" });
log({ checkpoint: "Finished ten-task fixture", refund: 22_750_000n, escrowBalance: 0n });

const branches = await f.open(id + 1n, 5);
await tx(owner, "Fund branch coverage campaign", [branches.create(), await branches.approveTrainer()]);
for (let task = 0; task < 3; task++) await tx(trainer, `Submit branch task ${task}`, [await branches.submit(task)]);
await tx(r1, "First approval for split verdict", [await branches.review(0, r1, true)]);
await tx(r2, "REQ-26 split verdict stays undecided", [await branches.review(0, r2, false)]);
assert.equal((await branches.submissions())[0]?.status, Status.AwaitingReview);
assert.equal((await branches.data()).released, 0n);
await tx(r3, "REQ-27 tiebreak approves", [await branches.review(0, r3, true)]);
assert.equal((await branches.submissions())[0]?.status, Status.Accepted);
const ownerReason = await hashText("Synthetic owner reason");
await tx(owner, "REQ-32 and REQ-35 owner rejects within window", [await branches.reject(0)]);
const rejected = (await branches.submissions())[0];
assert(rejected);
assert.equal(rejected.status, Status.RejectedByOrganization);
assert.equal(hex(rejected.reasonHash), ownerReason);
assert.equal((await branches.data()).released, 2_500_000n);
await tx(r2, "REQ-47 disagreeing reviewer cannot claim", await branches.claim(0, r2), { reject: "VerdictPending" });
const matchedBefore = await f.balance(await f.tokenAddress(r3));
await tx(r3, "FYEO-03 owner rejection prevents reviewer fee farming", await branches.claim(0, r3), { reject: "VerdictPending" });
assert.equal(await f.balance(await f.tokenAddress(r3)) - matchedBefore, 0n);
await tx(r1, "First rejecting review", [await branches.review(1, r1, false)]);
await tx(r2, "FYEO-03 rejection refunds the full task price", [await branches.review(1, r2, false)]);
assert.equal((await branches.submissions())[1]?.status, Status.RejectedByReviewers);
assert.equal((await branches.data()).released, 5_000_000n);
await tx(r1, "Claim fee on reviewer-rejected submission", await branches.claim(1, r1), { reject: "VerdictPending" });
await tx(r2, "Claim second fee on reviewer-rejected submission", await branches.claim(1, r2), { reject: "VerdictPending" });
await tx(owner, "Direct deposit into escrow", [branches.surplus(123n)]);
await tx(owner, "Close with three submissions and two unsubmitted tasks", [branches.close()]);
assert.equal((await branches.data()).released, 10_000_000n);
await f.travel(rejected.windowEnd + 10n);
await tx(caller, "REQ-40 rejection cannot settle after deadline", await branches.settle(0), { reject: "NotAccepted" });
await tx(r1, "FYEO-13 rejected work cannot pay fees after close", await branches.claim(0, r1), { reject: "VerdictPending" });
await tx(caller, "FYEO-04 expire an unreviewed task after close", [branches.expire(2)]);
await tx(caller, "FYEO-04 cannot refund a task twice", [branches.expire(2)], { reject: "VerdictFinal" });
await tx(owner, "Withdraw released funds after expiry", [branches.withdraw()]);
assert.equal(await f.balance(branches.escrow), 123n);
log({ checkpoint: "Branch coverage", campaign: branches.campaign, awaitingReview: 0n, unsolicitedSurplus: 123n });

type ModelTask = { submitted: boolean; votes: [number, boolean][]; status: Status; claimed: Set<number>; released: bigint; paid: bigint };
const matched = (task: ModelTask, approve: boolean) => approve === (task.status !== Status.RejectedByReviewers);
let rng = Number(process.env.LABELVAULT_FUZZ_SEED ?? 72413) >>> 0;
function choose(max: number) {
  rng = (Math.imul(rng, 1664525) + 1013904223) >>> 0;
  return rng % max;
}
const actionCount = 72;
const fuzz = await f.open(id + 2n, 5);
await tx(owner, "Fund invariant campaign", [fuzz.create(), await fuzz.approveTrainer()]);
const model: ModelTask[] = Array.from({ length: 5 }, () => ({
  submitted: false, votes: [], status: Status.AwaitingReview, claimed: new Set(), released: 0n, paid: 0n,
}));
let released = 0n;
let surplus = 0n;
let closed = false;
let totalPaid = 0n;
const actors = [r1, r2, r3];
const tracked = await Promise.all([trainer.address, ...actors.map(actor => actor.address),
  config.treasuryWallet, config.buybackWallet, owner.address].map(wallet => ata(wallet, f.mint)));
async function balances() { return Promise.all(tracked.map(f.balance)); }
await tx(owner, "Open the randomized action sequence with one submitted task", [await fuzz.submit(0)], { quiet: true });
model[0].submitted = true;

for (let step = 0; step < actionCount; step++) {
  const index = choose(model.length);
  const item = model[index];
  const reviewer = choose(3);
  const signer = actors[reviewer];
  const action = choose(step < 32 ? 7 : 9);
  const start = await balances();
  const expected = start.slice();
  const quiet = { quiet: true };
  if (action === 0 && !closed && !item.submitted) {
    await tx(trainer, "random submit", [await fuzz.submit(index)], quiet);
    item.submitted = true;
  } else if (action < 3 && item.submitted && item.status === Status.AwaitingReview && !item.votes.some(([v]) => v === reviewer) && await f.clock() < (await fuzz.submissions())[index]!.windowEnd) {
    const approve = choose(2) === 1;
    await tx(signer, "random review", [await fuzz.review(index, signer, approve)], quiet);
    item.votes.push([reviewer, approve]);
    if (item.votes.filter(([, v]) => v === approve).length === 2) {
      item.status = approve ? Status.Accepted : Status.RejectedByReviewers;
      item.released = approve ? PRICE - 2n * FEE - PAYOUT : PRICE;
      released += item.released;
    }
  } else if (action === 3 && item.status === Status.Accepted) {
    const end = (await fuzz.submissions())[index]!.windowEnd;
    if (await f.clock() < end && choose(2) === 0) {
      await tx(owner, "random owner rejection", [await fuzz.reject(index)], quiet);
      item.status = Status.RejectedByOrganization;
      item.released += PAYOUT + 2n * FEE;
      released += PAYOUT + 2n * FEE;
    } else {
      if (await f.clock() < end) await f.travel(end + 5n);
      await tx(caller, "random settlement", await fuzz.settle(index), quiet);
      item.status = Status.Settled;
      item.paid += PAYOUT;
      totalPaid += PAYOUT;
      expected[0] += REWARD;
      expected[4] += SHARE;
      expected[5] += SHARE;
    }
  } else if (action === 3 && item.status === Status.Settled) {
    await tx(caller, "random repeat settlement", await fuzz.settle(index), { ...quiet, reject: "AlreadySettled" });
  } else if (action === 4 && item.status === Status.Settled) {
    const vote = item.votes.find(([v]) => v === reviewer);
    if (vote) {
      if (!matched(item, vote[1]) || item.claimed.has(reviewer)) {
        await tx(signer, "random invalid claim", await fuzz.claim(index, signer), {
          ...quiet, reject: matched(item, vote[1]) ? "AlreadyClaimed" : "NotMatchingReviewer",
        });
      } else {
        await tx(signer, "random claim", await fuzz.claim(index, signer), quiet);
        item.claimed.add(reviewer);
        item.paid += FEE;
        totalPaid += FEE;
        expected[1 + reviewer] += FEE;
      }
    }
  } else if (action === 5) {
    const amount = BigInt(1 + choose(11));
    await tx(owner, "random external deposit", [fuzz.surplus(amount)], quiet);
    surplus += amount;
    expected[6] -= amount;
  } else if (action === 6 && released > 0n) {
    await tx(owner, "random withdrawal", [fuzz.withdraw()], quiet);
    expected[6] += released;
    totalPaid += released;
    released = 0n;
  } else if (action === 8 && !closed) {
    await tx(owner, "random close", [fuzz.close()], quiet);
    closed = true;
    for (const task of model.filter(t => !t.submitted)) {
      task.released = PRICE;
      released += PRICE;
    }
  }
  const [actual, current, balance, ending] = await Promise.all([fuzz.data(), fuzz.submissions(), f.balance(fuzz.escrow), balances()]);
  assert.deepEqual(ending, expected, `REQ-60/61 action ${step} payout delta`);
  assert.equal(actual.released, released);
  assert.equal(actual.status, closed ? CampaignStatus.Closed : CampaignStatus.Open);
  let promised = released;
  for (const [i, task] of model.entries()) {
    assert(task.released + task.paid <= PRICE, `REQ-59 task ${i} action ${step}`);
    assert.equal(current[i]?.status ?? null, task.submitted ? task.status : null);
    if ((!task.submitted && !closed) || (task.submitted && task.status === Status.AwaitingReview)) promised += PRICE;
    if (task.status === Status.Accepted) promised += PAYOUT;
    if (task.status === Status.Accepted || task.status === Status.Settled) promised += BigInt(2 - task.claimed.size) * FEE;
  }
  assert(balance >= promised, `REQ-58 action ${step}`);
  assert.equal(balance - promised, surplus);
  assert.equal(balance + totalPaid, 5n * PRICE + surplus);
}
log({ checkpoint: "Randomized escrow invariants passed", actions: actionCount, escrow: fuzz.escrow, program: LABELVAULT_PROGRAM_ADDRESS,
  approvalWindow: config.approvalWindowSecs });
