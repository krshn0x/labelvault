import assert from "node:assert/strict";
import test from "node:test";
import { createSolanaRpcFromTransport, getAddressDecoder, type Address, type RpcTransport } from "@solana/kit";
import { chain, reviewPda, toBase64 } from "../shared/chain";
import { getReviewEncoder, LABELVAULT_PROGRAM_ADDRESS } from "../shared/generated";

test("the review queue keeps its order across Solana RPC batches", async () => {
  const addressFor = (index: number) => getAddressDecoder().decode(Uint8Array.of(index, ...new Uint8Array(31)));
  const reviewer = addressFor(250);
  const submissions = Array.from({ length: 200 }, (_, index) => addressFor(index + 1));
  const accounts = new Map(await Promise.all(submissions.map(async (submission) => {
    const key = await reviewPda(submission, reviewer);
    const data = getReviewEncoder().encode({ submission, reviewer, approve: true, rating: 4,
      noteHash: new Uint8Array(32), feeClaimed: false, bump: 255 });
    return [key, { data: [toBase64(data), "base64"], executable: false, lamports: 1,
      owner: LABELVAULT_PROGRAM_ADDRESS, rentEpoch: 0, space: data.length }] as const;
  })));
  accounts.delete(await reviewPda(submissions[125], reviewer));
  accounts.delete(await reviewPda(submissions[160], reviewer));
  const requested: number[] = [];
  const transport = (async ({ payload }: Parameters<RpcTransport>[0]) => {
    const request = payload as { method: string; params: [Address[], unknown] };
    assert.equal(request.method, "getMultipleAccounts");
    const [keys] = request.params;
    requested.push(keys.length);
    return { result: { context: { slot: 1 }, value: keys.map(key => accounts.get(key) ?? null) } };
  }) as RpcTransport;
  const ledger = chain(createSolanaRpcFromTransport(transport));

  assert.equal(await ledger.firstUnreviewed([], reviewer), -1);
  assert.deepEqual(requested, []);
  assert.equal(await ledger.firstUnreviewed(submissions, reviewer), 125);
  assert.deepEqual(requested, [100, 100]);
  requested.length = 0;
  assert.equal(await ledger.firstUnreviewed(submissions.slice(0, 100), reviewer), -1);
  assert.deepEqual(requested, [100]);
});
