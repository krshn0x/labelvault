import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { address, getAddressDecoder, type Address } from "@solana/kit";
import { programDataPda, type Rpc } from "../shared/chain";
import { LABELVAULT_PROGRAM_ADDRESS } from "../shared/generated";

// solana-loader-v3-interface UpgradeableLoaderState, including the enum tag.
export const LOADER = address("BPFLoaderUpgradeab1e11111111111111111111111");
export const DATA_HEADER = 45;
export const BUFFER_HEADER = 37;
export const sha256 = (data: Buffer) => createHash("sha256").update(data).digest("hex");

export function decodeRelease(program: Buffer, data: Buffer, expectedData: Address) {
  const decoder = getAddressDecoder();
  if (program.length !== 36 || program.readUInt32LE() !== 2 || decoder.decode(program.subarray(4)) !== expectedData) {
    throw new Error("Program does not link to its canonical ProgramData account");
  }
  if (data.length <= DATA_HEADER || data.readUInt32LE() !== 3 || data[12] !== 1) {
    throw new Error("Invalid ProgramData or missing upgrade authority");
  }
  return {
    authority: decoder.decode(data.subarray(13, DATA_HEADER)),
    slot: data.readBigUInt64LE(4),
    bytes: data.subarray(DATA_HEADER),
  };
}

export function matchesRelease(live: Buffer, artifact: Buffer) {
  return artifact.length > 0 && live.subarray(0, artifact.length).equals(artifact)
    && live.subarray(artifact.length).every(byte => byte === 0);
}

export async function readDeployment(rpc: Rpc) {
  const pda = await programDataPda();
  const { context, value: [program, data] } = await rpc.getMultipleAccounts(
    [LABELVAULT_PROGRAM_ADDRESS, pda], { encoding: "base64", commitment: "finalized" },
  ).send();
  if (!program?.executable || program.owner !== LOADER || !data || data.executable || data.owner !== LOADER) {
    throw new Error("Expected an executable loader-v3 program and its ProgramData");
  }
  const live = decodeRelease(Buffer.from(program.data[0], "base64"), Buffer.from(data.data[0], "base64"), pda);
  return { ...live, rent: data.lamports, context };
}

export async function readRelease(rpc: Rpc) {
  const artifact = await readFile(new URL("../../target/deploy/labelvault.so", import.meta.url));
  if (artifact.readUInt32BE() !== 0x7f454c46) throw new Error("Expected a LabelVault ELF build");
  if (sha256(artifact) === "941a1fa30caa08b45532487497d03e265703357eac483b5d7cd4d3a3d8b3f9a7") {
    throw new Error("The local artifact predates the security fixes. Rebuild before continuing.");
  }
  const live = await readDeployment(rpc);
  return { ...live, artifact, matches: matchesRelease(live.bytes, artifact) };
}

export async function requireDeployedBuild(rpc: Rpc) {
  const live = await readRelease(rpc);
  if (!live.matches) throw new Error("Devnet differs from target/deploy/labelvault.so. Verify the release before sending transactions.");
}
