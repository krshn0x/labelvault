import assert from "node:assert/strict";
import test from "node:test";
import { address } from "@solana/kit";
import { APPROVAL_WINDOW, type Rpc } from "../shared/chain";
import { getInitializeConfigInstructionDataDecoder } from "../shared/generated";
import { authority, initialize, fundingQuote, units } from "../shared/wallet-funding";
import { dataset, propose, readRoles } from "../shared/wallet-roles";
import { signAndSend, type Preview } from "../shared/live-signing";

const uninitialized = { getAccountInfo: () => ({ send: async () => ({ value: null }) }) } as unknown as Rpc;
test("setup always encodes a 72-hour owner window", async () => {
  const plan = await initialize(authority);
  assert.equal(plan.instructions.length, 1);
  const data = getInitializeConfigInstructionDataDecoder().decode(plan.instructions[0].data!);
  assert.equal(APPROVAL_WINDOW, 72n * 3600n);
  assert.equal(data.approvalWindowSecs, APPROVAL_WINDOW);
  assert.equal(data.treasuryWallet, authority);
  assert.equal(data.buybackWallet, authority);
});
test("only the authority can preview setup and funding waits for configuration", async () => {
  const guest = address("11111111111111111111111111111111");
  assert.equal((await readRoles(uninitialized, authority)).setup, true);
  assert.equal((await readRoles(uninitialized, guest)).setup, false);
  await assert.rejects(propose(uninitialized, guest, { kind: "setup" }), /eligible/);
  await assert.rejects(
    propose(uninitialized, authority, {
      kind: "fund",
      name: "Test",
      asset: { mint: guest, source: guest, balance: 0n, decimals: 6 },
      reward: "1",
      prompts: ["Ticket"],
    }),
    /eligible/,
  );
});
test("campaign files preserve participant data but cannot assign roles", () => {
  const payload = { name: "Support", campaign: authority, prompts: ["abc"], answers: ["xyz"] };
  assert.deepEqual(dataset({ ...payload, admin: true, reviewer: true }), payload);
  assert.throws(() => dataset({ ...payload, answers: [] }));
  assert.throws(() =>
    dataset({ ...payload, prompts: Array(201).fill("ticket"), answers: Array(201).fill("") }),
  );
});
test("outdated previews never request wallet signatures", async () => {
  const old = { created: Date.now() - 60000 } as Preview;
  await assert.rejects(
    signAndSend(
      uninitialized,
      old,
      async () => assert.fail(),
      () => assert.fail(),
    ),
    /expired/,
  );
});

test("funding uses the selected mint's decimals and exact integer balances", () => {
  const q = fundingQuote("2", 9, 3);
  assert.equal(q.totalDeposit, 15000000000n);
  assert.equal(units(q.reviewFee, 9), "0.5");
  assert.equal(units(18446744073709551615n, 9), "18446744073.709551615");
  for (const input of ["-3", "1.0000001", "0", ".", "1e10", "0.000001"])
    assert.throws(() => fundingQuote(input, 6, 1));
});
