import assert from "node:assert/strict";
import { generateKeyPairSigner, lamports } from "@solana/kit";
import { getCreateAccountInstruction, getTransferSolInstruction } from "@solana-program/system";
import { getInitializeMint2Instruction, getMintSize, TOKEN_PROGRAM_ADDRESS } from "@solana-program/token";
import { fixture, localTestPayer, PRICE, FEE } from "./fixture";
import { APPROVAL_WINDOW, configPda, programDataPda, reviewerPda, trainerAccessPda } from "../shared/chain";
import * as ix from "../shared/generated";

const url = process.env.LABELVAULT_RPC ?? "http://127.0.0.1:18929";
const admin = await localTestPayer(url);
const f = await fixture(url, admin, { localRehearsal: true });
const { owner, trainer, caller, reviewers: [one, two, three], transact: tx } = f;
await tx(admin, "Fund attack test wallet", [getTransferSolInstruction({ source: admin, destination: caller.address, amount: lamports(25_000_000n) })]);
await tx(caller, "FYEO-17 first caller cannot seize configuration", [ix.getInitializeConfigInstruction({
  admin: caller, config: await configPda(), programData: await programDataPda(), trainerBps: 4000, reviewerBps: 3000,
  treasuryBps: 1500, buybackBps: 1500, approvalWindowSecs: APPROVAL_WINDOW,
  treasuryWallet: caller.address, buybackWallet: caller.address,
})], { reject: "NotAdmin" });
assert.equal(await f.ledger.config(), null);
await f.prepare();
const c = await f.open(BigInt(Date.now()), 4);
const freeze = await generateKeyPairSigner();
const size = BigInt(getMintSize());
await tx(admin, "Create a freezable classic SPL mint", [
  getCreateAccountInstruction({ payer: admin, newAccount: freeze, lamports: await f.rpc.getMinimumBalanceForRentExemption(size).send(), space: size, programAddress: TOKEN_PROGRAM_ADDRESS }),
  getInitializeMint2Instruction({ mint: freeze.address, mintAuthority: admin.address, freezeAuthority: admin.address, decimals: 6 }),
]);
await tx(owner, "FYEO-01 reject freeze-authority griefing", [c.create(undefined, undefined, { mint: freeze.address })], { reject: "FreezableMint" });
await tx(owner, "Fund four test tasks", [c.create()]);
await tx(caller, "FYEO-05 unsolicited trainer cannot claim any slot", [await c.submit(0, caller)], { reject: "AccountNotInitialized" });
await tx(caller, "FYEO-05 only owner approves trainers", [await c.approveTrainer(caller)], { reject: "NotCampaignOwner" });
await tx(owner, "Approve campaign trainer", [await c.approveTrainer()]);
for (let task = 0; task < 4; task++) await tx(trainer, `Submit task ${task}`, [await c.submit(task)]);
await tx(admin, "Approve owner as a protocol reviewer", [ix.getApproveReviewerInstruction({ admin, config: await configPda(), reviewer: owner.address, reviewerProfile: await reviewerPda(owner.address) })]);
await tx(owner, "FYEO-06 owner cannot review their campaign directly", [await c.review(1, owner, false)], { reject: "CannotReviewOwnWork" });
await tx(owner, "FYEO-04 unreviewed work cannot expire early", [c.expire(0)], { reject: "ReviewWindowOpen" });
for (const reviewer of [one, two]) await tx(reviewer, "Reject junk work", [await c.review(1, reviewer, false)]);
assert.equal((await c.data()).released, PRICE);
await tx(one, "FYEO-03/13 colluding rejecting reviewers earn nothing", await c.claim(1, one), { reject: "VerdictPending" });
for (const reviewer of [one, two]) await tx(reviewer, "Approve task subject to owner veto", [await c.review(2, reviewer, true)]);
await tx(one, "FYEO-03 cannot claim before owner window ends", await c.claim(2, one), { reject: "VerdictPending" });
await tx(owner, "Reject fraudulent acceptance", [await c.reject(2)]);
await tx(one, "FYEO-03 owner veto cancels fees", await c.claim(2, one), { reject: "VerdictPending" });
assert.equal((await c.data()).released, 2n * PRICE);
await tx(caller, "FYEO-16 non-admin cannot revoke", [ix.getRevokeReviewerInstruction({ admin: caller, config: await configPda(), reviewerProfile: await reviewerPda(three.address) })], { reject: "NotAdmin" });
await tx(admin, "FYEO-16/18 revoke reviewer", [ix.getRevokeReviewerInstruction({ admin, config: await configPda(), reviewerProfile: await reviewerPda(three.address) })]);
assert.equal(await f.ledger.reviewer(three.address), false);
await tx(three, "FYEO-16 revoked reviewer cannot vote", [await c.review(3, three, true)], { reject: "AccountNotInitialized" });
for (const reviewer of [one, two]) await tx(reviewer, "Approve legitimate work", [await c.review(3, reviewer, true)]);
await tx(owner, "Revoke trainer access", [ix.getRevokeTrainerInstruction({ owner, campaign: c.campaign, trainerAccess: await trainerAccessPda(c.campaign, trainer.address) })]);
assert.equal(await f.ledger.trainerAccess(c.campaign, trainer.address), false);
await tx(caller, "FYEO-14 stranger cannot rotate config", [ix.getRotateConfigInstruction({ admin: caller, newAdmin: caller, config: await configPda(), treasuryWallet: caller.address, buybackWallet: caller.address })], { reject: "NotAdmin" });
await tx(admin, "FYEO-14 both admins sign authority handover", [ix.getRotateConfigInstruction({ admin, newAdmin: owner, config: await configPda(), treasuryWallet: f.treasury.address, buybackWallet: f.buyback.address })]);
assert.equal((await f.ledger.config())?.admin, owner.address);
await tx(admin, "FYEO-14 former admin loses authority", [ix.getApproveReviewerInstruction({ admin, config: await configPda(), reviewer: caller.address, reviewerProfile: await reviewerPda(caller.address) })], { reject: "NotAdmin" });
await tx(owner, "Close campaign", [c.close()]);
const pending = (await c.submissions())[0]!;
await f.travel(pending.windowEnd);
await tx(one, "FYEO-04 late reviews cannot race refunds", [await c.review(0, one, true)], { reject: "ReviewWindowEnded" });
await tx(caller, "FYEO-04 permissionless expiry refunds pending work after close", [c.expire(0)]);
assert.equal((await c.submissions())[0]?.status, ix.SubmissionStatus.Expired);
await tx(caller, "FYEO-04 refund can happen only once", [c.expire(0)], { reject: "VerdictFinal" });
const accepted = (await c.submissions())[3]!;
await f.travel(accepted.windowEnd);
await tx(caller, "Settle legitimate work", await c.settle(3));
for (const reviewer of [one, two]) await tx(reviewer, "Claim only settled accepted fees", await c.claim(3, reviewer));
assert.equal(await f.balance(await f.tokenAddress(one)), FEE);
await tx(owner, "Withdraw all released budgets", [c.withdraw()]);
assert.equal(await f.balance(c.escrow), 0n);
console.log("PASS FYEO program regressions, refund accounting, revocation and authority handover");
