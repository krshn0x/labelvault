import assert from "node:assert/strict";
import test from "node:test";
import {
  blockhash,
  createTransactionMessage,
  generateKeyPairSigner,
  getSignatureFromTransaction,
  getTransactionEncoder,
  getBase64EncodedWireTransaction,
  partiallySignTransaction,
  setTransactionMessageComputeUnitLimit,
  setTransactionMessageComputeUnitPrice,
  type Instruction,
} from "@solana/kit";
import { campaignPda, campaignTransaction, type Rpc } from "../shared/chain";
import { fundCampaign } from "../shared/wallet-funding";
import { preview, signAndSend } from "../shared/live-signing";

async function setup() {
  const signer = await generateKeyPairSigner();
  const owner = signer.address;
  const lifetime = { blockhash: blockhash("11111111111111111111111111111111"), lastValidBlockHeight: 150n };
  const result = <T>(value: T) => ({ send: async () => value });
  const sent: string[] = [];
  let receipt = "";
  const rpc = {
    getBalance: () => result({ value: 1_000_000_000n }),
    getMinimumBalanceForRentExemption: () => result(1000n),
    getLatestBlockhash: () => result({ value: lifetime }),
    simulateTransaction: () =>
      result({
        value: { err: null, fee: 5001n, preBalances: [1_000_000_000n], postBalances: [977_492_999n] },
      }),
    getFeeForMessage: () => result({ value: 80_000n }),
    getBlockHeight: () => result(2n),
    sendTransaction: (wire: string) => {
      sent.push(wire);
      return result(receipt);
    },
  } as unknown as Rpc;
  const plan = await fundCampaign(rpc, owner, await campaignPda(owner, 4n), 4n, 3, "0.003");
  const prepared = await preview(rpc, owner, plan, 0);
  const budget: readonly Instruction[] = setTransactionMessageComputeUnitPrice(
    250_000n,
    setTransactionMessageComputeUnitLimit(300_000, createTransactionMessage({ version: 0 })),
  ).instructions;
  async function wallet(actions = plan.instructions, extra: readonly Instruction[] = budget) {
    const tx = campaignTransaction(owner, [...extra, ...actions], 0, lifetime);
    const signed = await partiallySignTransaction([signer.keyPair], tx);
    receipt = getSignatureFromTransaction(signed);
    return {
      bytes: new Uint8Array(getTransactionEncoder().encode(signed)),
      wire: getBase64EncodedWireTransaction(signed),
    };
  }
  return { rpc, sent, prepared, wallet, budget, plan };
}

test("Phantom priority fee changes require approval and retain the exact signed wire", async () => {
  const { rpc, sent, prepared, wallet } = await setup();
  const signed = await wallet();
  let approved = false;
  await assert.rejects(
    signAndSend(
      rpc,
      prepared,
      async () => signed.bytes,
      () => assert.fail(),
      undefined,
      () => false,
    ),
    /not approved/,
  );
  assert.deepEqual(sent, []);
  await signAndSend(
    rpc,
    prepared,
    async () => signed.bytes,
    () => assert(approved),
    undefined,
    ({ fee, debit }) => {
      assert.equal(fee, 80_000n);
      assert.equal(debit, 22_582_000n);
      approved = true;
      return true;
    },
  );
  assert.deepEqual(sent, [signed.wire]);
});

test("different deposit, recipient, extra instruction or duplicate fee cannot pass as a fee change", async () => {
  const { rpc, sent, prepared, wallet, budget, plan } = await setup();
  const [create, init, fund, close] = plan.instructions;
  const data = new Uint8Array(fund.data!);
  data[data.length - 1] ^= 1;
  const accounts = close.accounts!.map((a, i) =>
    i === 1 ? { ...a, address: fund.accounts![4].address } : a,
  );
  for (const signed of [
    await wallet([create, init, { ...fund, data }, close]),
    await wallet([create, init, fund, { ...close, accounts }]),
    await wallet([...plan.instructions, close]),
    await wallet(plan.instructions, [...budget, budget[1]]),
  ])
    await assert.rejects(
      signAndSend(
        rpc,
        prepared,
        async () => signed.bytes,
        () => assert.fail(),
        undefined,
        () => assert.fail(),
      ),
      /beyond network fees/,
    );
  assert.deepEqual(sent, []);
});

test("missing and invalid Phantom signatures never reach the RPC", async () => {
  const { rpc, sent, prepared, wallet } = await setup();
  await assert.rejects(
    signAndSend(
      rpc,
      prepared,
      async (bytes) => bytes,
      () => assert.fail(),
    ),
    /did not sign/,
  );
  const { bytes } = await wallet();
  bytes[1] ^= 1;
  await assert.rejects(
    signAndSend(
      rpc,
      prepared,
      async () => bytes,
      () => assert.fail(),
    ),
    /signature does not match/,
  );
  assert.deepEqual(sent, []);
});
