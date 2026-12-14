// Read-only preflight for the transition from the original, empty Devnet deployment.
import { AccountRole, address, createNoopSigner, generateKeyPairSigner } from "@solana/kit";
import { getCreateAccountInstruction } from "@solana-program/system";
import { DEVNET_RPC, rpcFor, unsignedTransaction } from "../shared/chain";
import { LABELVAULT_PROGRAM_ADDRESS } from "../shared/generated";
import { verifyDevnetRpc } from "../shared/network";
import { BUFFER_HEADER, DATA_HEADER, LOADER, readRelease, sha256 } from "./program-release";

const expected = process.env.LABELVAULT_UPGRADE_AUTHORITY;
if (!expected) throw new Error("Set LABELVAULT_UPGRADE_AUTHORITY to the expected public address");
const payer = address(expected);
const rpc = rpcFor(process.env.LABELVAULT_DEVNET_RPC ?? DEVNET_RPC);
await verifyDevnetRpc(rpc);
const live = await readRelease(rpc);
console.log("PASS  Devnet program", LABELVAULT_PROGRAM_ADDRESS);
console.log("INFO  Live payload SHA-256", sha256(live.bytes), "at deployment slot", String(live.slot));
console.log("INFO  Local binary SHA-256", sha256(live.artifact));
if (live.authority !== payer) throw new Error("Unexpected upgrade authority");
console.log("PASS  Expected upgrade authority", payer);
if (live.matches) {
  console.log("PASS  Live program matches the local artifact. No upload needed.");
} else {
  const opts = { commitment: "finalized", minContextSlot: live.context.slot } as const;
  const inventory = await rpc.getProgramAccounts(LABELVAULT_PROGRAM_ADDRESS, {
    ...opts, encoding: "base64", dataSlice: { offset: 0, length: 0 }, withContext: true,
  }).send();
  if (inventory.value.length) {
    throw new Error(`Found ${inventory.value.length} program accounts. Review legacy obligations before upgrading.`);
  }
  console.log("PASS  No program-owned accounts at finalized slot", String(inventory.context.slot));
  const space = BigInt(BUFFER_HEADER + live.artifact.length);
  const [bufferRent, targetRent, balance] = await Promise.all([
    rpc.getMinimumBalanceForRentExemption(space).send(),
    rpc.getMinimumBalanceForRentExemption(BigInt(DATA_HEADER + Math.max(live.bytes.length, live.artifact.length))).send(),
    rpc.getBalance(payer, opts).send(),
  ]);
  const increase = targetRent > live.rent ? targetRent - live.rent : 0n;
  const peak = increase + bufferRent;
  console.log("INFO  Rent in lamports, excluding fees", { bufferRent, increase, peak, balance: balance.value });
  if (balance.value <= peak) throw new Error("Insufficient rent plus fee headroom");
  const buffer = await generateKeyPairSigner();
  await unsignedTransaction(rpc, payer, [
    getCreateAccountInstruction({ payer: createNoopSigner(payer), newAccount: buffer, lamports: bufferRent,
      space, programAddress: LOADER }),
    { programAddress: LOADER, accounts: [
      { address: buffer.address, role: AccountRole.WRITABLE },
      { address: payer, role: AccountRole.READONLY },
    ], data: new Uint8Array(4) }, // InitializeBuffer, loader-v3 discriminator 0
  ], 0);
  console.log("PASS  Unsigned buffer creation and initialization simulation only. Upgrade pending.");
}
