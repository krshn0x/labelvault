// Offline Surfpool only. Each action uses a separate throwaway wallet as fee payer.
import assert from "node:assert/strict";
import {
  generateKeyPairSigner,
  getTransactionDecoder,
  getTransactionEncoder,
  partiallySignTransaction,
  type KeyPairSigner,
} from "@solana/kit";
import {
  fetchToken,
  getMintSize,
  getInitializeMint2Instruction,
  getMintToInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { getCreateAccountInstruction } from "@solana-program/system";
import { ata, rpcFor, ensureAta } from "../shared/chain";
import { initialize, fundingAssets, type Plan } from "../shared/wallet-funding";
import { signAndSend, preview, confirm } from "../shared/live-signing";
import { propose, readRoles, dataset, type Dataset, type Request } from "../shared/wallet-roles";
import { localTestPayer, send } from "./fixture";
const url = "http://127.0.0.1:18939";
if (process.env.LABELVAULT_KEYPAIR)
  throw Error("Unset LABELVAULT_KEYPAIR. This rehearsal only uses disposable keys.");
const rpc = rpcFor(url);
async function control(method: string, params: unknown[]) {
  const reply = await fetch(url, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  assert.equal((await reply.json()).error, undefined);
}
const admin = await localTestPayer(url);
const [owner, trainer, r1, r2, r3] = await Promise.all(
  Array.from({ length: 5 }, () => generateKeyPairSigner()),
);
for (const wallet of [owner, trainer, r1, r2, r3])
  await control("surfnet_setAccount", [wallet.address, { lamports: 2000000000 }]);
async function sign(w: KeyPairSigner, plan: Plan) {
  const p = await preview(rpc, w.address, plan, 0);
  const sig = await signAndSend(
    rpc,
    p,
    async (bytes) =>
      new Uint8Array(
        getTransactionEncoder().encode(
          await partiallySignTransaction([w.keyPair], getTransactionDecoder().decode(bytes)),
        ),
      ),
    () => {},
  );
  await confirm(rpc, sig);
  console.log(plan.title);
}
let data: Dataset | undefined;
const planFor = (w: KeyPairSigner, request: Request, i = 0) => propose(rpc, w.address, request, data, i);
async function act(w: KeyPairSigner, request: Request, i = 0) {
  const proposal = await planFor(w, request, i);
  await sign(w, proposal.plan);
  if (proposal.save) data = dataset(JSON.parse(JSON.stringify(proposal.save)));
}
const work = async (w: KeyPairSigner, i = 0) => (await readRoles(rpc, w.address, data, i)).work!;
const review = { kind: "review", text: "Verified the categorization", rating: 5, approve: true } as const;
const answer = { kind: "answer", text: "Billing" } as const;
await sign(admin, await initialize(admin.address));
// Seed a balance on the isolated validator before opening the application workflow.
const unit = 1_000_000n;
const mintSigner = await generateKeyPairSigner(),
  mint = mintSigner.address;
const size = BigInt(getMintSize()),
  rent = await rpc.getMinimumBalanceForRentExemption(size).send();
const source = await ata(owner.address, mint);
await send(rpc, admin, "Fund fixture wallet", [
  getCreateAccountInstruction({
    payer: admin,
    newAccount: mintSigner,
    lamports: rent,
    space: size,
    programAddress: TOKEN_PROGRAM_ADDRESS,
  }),
  getInitializeMint2Instruction({ mint, decimals: 6, mintAuthority: admin.address, freezeAuthority: null }),
  await ensureAta(admin, owner.address, mint),
  getMintToInstruction({ mint, token: source, mintAuthority: admin, amount: 16n * unit }),
]);
const [asset] = await fundingAssets(rpc, owner.address);
assert.equal(asset.balance, 16n * unit);
const fund = {
  kind: "fund",
  name: "Support",
  asset,
  reward: "2",
  prompts: ["Charged twice", "Order missing", "Wrong size"],
} as const;
const funding = { ...fund, prompts: [...fund.prompts] };
await assert.rejects(planFor(owner, { ...funding, reward: "3" }), /Insufficient/);
await assert.rejects(planFor(trainer, funding), /account changed/);
await act(owner, funding);
assert.equal((await fetchToken(rpc, source, { commitment: "confirmed" })).data.amount, unit);

const approve = { kind: "trainer", target: trainer.address, revoke: false } as const;
await assert.rejects(planFor(admin, approve), /eligible/);
await assert.rejects(planFor(trainer, answer), /eligible/);
await act(owner, approve);
assert((await work(trainer)).canSubmit);
await act(owner, { ...approve, revoke: true });
assert(!(await work(trainer)).canSubmit);
await act(owner, approve);
await act(trainer, answer);
await act(trainer, { ...answer, text: "Delivery" }, 1);
await assert.rejects(planFor(trainer, answer), /eligible/);
for (const w of [trainer, owner, r1, r2, r3]) {
  const access = { kind: "reviewer", target: w.address, revoke: false } as const;
  await assert.rejects(planFor(owner, access), /eligible|different/);
  if (w === owner || w === trainer) await assert.rejects(planFor(admin, access), /different/);
  else await act(admin, access);
}
// Having a reviewer profile does not permit spending another wallet’s funds.
await assert.rejects(planFor(r1, funding), /account changed/);
await assert.rejects(planFor(owner, { ...approve, target: owner.address }), /different/);
for (const w of [owner, trainer]) await assert.rejects(planFor(w, review), /eligible/);
assert(data);
const forged = { ...data, answers: ["altered", "Delivery", ""] };
await assert.rejects(propose(rpc, r1.address, review, forged), /eligible/);
await act(r1, review);
await assert.rejects(planFor(owner, { ...approve, target: r1.address }), /already reviewed/);
await assert.rejects(planFor(r1, review), /eligible/);
await act(r2, { ...review, approve: false });
assert((await work(r3)).canReview);
await act(r3, review);
await act(r1, review, 1);
await act(r2, review, 1);
await act(owner, { kind: "veto", text: "Missing evidence" }, 1);
const accepted = await work(owner);
assert.equal(accepted.campaign.approvalWindowSecs, 259200n);
await assert.rejects(act(owner, { kind: "settle" }), /Simulation failed/);
await control("surfnet_timeTravel", [{ absoluteTimestamp: Number(accepted.sub!.windowEnd + 2n) * 1000 }]);
await act(owner, { kind: "settle" });
await assert.rejects(planFor(r2, { kind: "claim" }), /eligible/);
await act(admin, { kind: "reviewer", target: r1.address, revoke: true });
assert(!(await readRoles(rpc, r1.address, data)).reviewer);
for (const w of [r1, r3]) {
  await act(w, { kind: "claim" });
  await assert.rejects(planFor(w, { kind: "claim" }), /eligible/);
}
await act(owner, { kind: "close" });
await act(owner, { kind: "withdraw" });
for (const [addr, amount] of [
  [r1.address, unit / 2n],
  [r3.address, unit / 2n],
  [trainer.address, 2n * unit],
  [owner.address, 11500000n],
  [admin.address, 1500000n],
  [data.campaign, 0n],
] as const) {
  const token = await fetchToken(rpc, await ata(addr, accepted.campaign.mint), { commitment: "confirmed" });
  assert.equal(token.data.amount, amount);
}
console.log("PASS · 6 wallets, 72h, all 15 TEST accounted for.");

// A reviewer and a labeller from the first campaign may each own an independent campaign.
assert((await readRoles(rpc, r3.address)).reviewer);
assert((await work(trainer)).trainer);
const campaigns: Dataset[] = [];
for (const participant of [r3, trainer]) {
  const [balance] = await fundingAssets(rpc, participant.address);
  const next = await propose(rpc, participant.address, {
    kind: "fund",
    name: "Independent campaign",
    asset: balance,
    reward: "0.1",
    prompts: ["Where is my order?"],
  });
  assert(next.save);
  campaigns.push(next.save);
  await sign(participant, next.plan);
  const roles = await readRoles(rpc, participant.address, next.save);
  assert(roles.work?.owner);
  assert.equal(roles.work.campaign.owner, participant.address);
  assert(!roles.reviewer && !roles.work.trainer && !roles.work.canSubmit);
  await assert.rejects(propose(rpc, participant.address, answer, next.save), /eligible/);
  await assert.rejects(propose(rpc, participant.address, review, next.save), /eligible/);
}
console.log("PASS · reviewer and labeller funded separate campaigns with their own wallets.");
// The same two participants now exchange roles, without self-labelling or self-review.
data = campaigns[0];
await act(r3, { ...approve, target: owner.address });
await act(owner, answer);
await act(admin, { kind: "reviewer", target: trainer.address, revoke: false });
assert((await work(trainer)).canReview);
await act(trainer, review);
await assert.rejects(planFor(r3, review), /eligible/);
await assert.rejects(planFor(r3, { ...approve, target: trainer.address }), /already reviewed/);
data = campaigns[1];
await act(trainer, { ...approve, target: r3.address });
assert((await work(r3)).canSubmit);
assert(!(await readRoles(rpc, r3.address, data)).reviewer);
await act(r3, answer);
await act(trainer, { ...approve, target: r3.address, revoke: true });
for (const w of [trainer, r3]) await assert.rejects(planFor(w, review), /eligible/);
assert((await work(r2)).canReview);
console.log("PASS · one wallet can own, label and review in separate campaigns.");
