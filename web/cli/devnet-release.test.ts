// Read-only receipt checks for the December 14 release. No keys, local binary or transactions required.
import assert from "node:assert/strict";
import test from "node:test";
import { signature } from "@solana/kit";
import { DEVNET_RPC, rpcFor } from "../shared/chain";
import { LABELVAULT_PROGRAM_ADDRESS } from "../shared/generated";
import { verifyDevnetRpc } from "../shared/network";
import { readDeployment, sha256 } from "./program-release";

const receipt = signature("2duNbhs6obtQZTXBcJ3xXvJbf6NgzVAdW2P6ZzP3m9K5F97tn8834NFtqxkdoHTApH2y58RZE8hEd7Z98fXBzYny");
const slot = 532934926n;
const rpc = rpcFor(process.env.LABELVAULT_DEVNET_RPC ?? DEVNET_RPC);
await verifyDevnetRpc(rpc);
const live = await readDeployment(rpc);
console.log("LabelVault  /  Solana Devnet  /  read-only release verification");
console.log("Program", LABELVAULT_PROGRAM_ADDRESS);
console.log("Finalized RPC slot", String(live.context.slot));

test("Devnet executable and canonical ProgramData point to the approved release", () => {
  assert.equal(LABELVAULT_PROGRAM_ADDRESS, "5Gcnhh9acVyx2QTG9gtdG1gr4pLJhfTk7RR1wihH6cYn");
  assert.equal(live.slot, slot);
  assert.equal(live.authority, "DsDDDEA5Q9mnJSj2HB51Pc1UCEDrmGGbCc2CdaQYJmmJ");
});

test("Upgrade transaction finalized successfully at slot 532934926", async () => {
  const { value: [status] } = await rpc.getSignatureStatuses([receipt], { searchTransactionHistory: true }).send();
  assert(status, "Upgrade receipt unavailable from this RPC");
  assert.equal(status.confirmationStatus, "finalized");
  assert.equal(status.err, null);
  assert.equal(status.slot, slot);
});

test("SBPFv3 executable matches the tested 416,560-byte binary", () => {
  assert.equal(live.bytes.readUInt32BE(0), 0x7f454c46);
  assert.equal(live.bytes.readUInt32LE(48), 3);
  assert.equal(sha256(live.bytes.subarray(0, 416560)), "74e3b22fa9a0efed5840020227362b488420f47a6b64a870ee18f5c48f32cc33");
});

test("All remaining ProgramData capacity is zero-filled", () => {
  assert.equal(live.bytes.length, 496744);
  assert(live.bytes.subarray(416560).every(byte => byte === 0));
});
