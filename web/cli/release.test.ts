import assert from "node:assert/strict";
import test from "node:test";
import { getAddressEncoder } from "@solana/kit";
import { LABELVAULT_PROGRAM_ADDRESS } from "../shared/generated";
import { programDataPda } from "../shared/chain";
import { decodeRelease, matchesRelease } from "./program-release";

test("loader-v3 release checks canonical linkage and requires a live upgrade authority", async () => {
  const pda = await programDataPda();
  const program = Buffer.alloc(36);
  program.writeUInt32LE(2);
  program.set(getAddressEncoder().encode(pda), 4);
  const data = Buffer.alloc(48);
  data.writeUInt32LE(3);
  data.writeBigUInt64LE(42n, 4);
  data[12] = 1;
  data.set(getAddressEncoder().encode(LABELVAULT_PROGRAM_ADDRESS), 13);
  data.set([1, 2, 3], 45);
  assert.deepEqual(decodeRelease(program, data, pda), {
    authority: LABELVAULT_PROGRAM_ADDRESS, slot: 42n, bytes: Buffer.from([1, 2, 3]),
  });
  assert.throws(() => decodeRelease(program, data, LABELVAULT_PROGRAM_ADDRESS), /canonical/);
  data[12] = 0;
  assert.throws(() => decodeRelease(program, data, pda), /authority/);
  assert.throws(() => decodeRelease(program, Buffer.alloc(1), pda), /Invalid/);
});

test("live ELF comparison permits only trailing zero padding", () => {
  const artifact = Buffer.from([1, 2, 3]);
  assert(matchesRelease(artifact, artifact));
  assert(matchesRelease(Buffer.from([1, 2, 3, 0]), artifact));
  for (const bytes of [[1, 2], [1, 2, 3, 4], [1, 9, 3]]) {
    assert(!matchesRelease(Buffer.from(bytes), artifact));
  }
  assert(!matchesRelease(Buffer.alloc(3), Buffer.alloc(0)));
});
