import { generateKeyPairSync } from "node:crypto";
import { chmod, lstat, mkdir, readFile, writeFile } from "node:fs/promises";
import { join, relative, resolve, isAbsolute } from "node:path";
import { fileURLToPath } from "node:url";
import { createKeyPairSignerFromBytes, type Address, type KeyPairSigner } from "@solana/kit";

// Persistent demo identities. Each file is a solana-keygen style JSON array of 64 bytes
// (32-byte seed followed by the public key). Only addresses ever leave this module.
// treasury and buyback are dedicated payout wallets: only their addresses are used on chain, and
// they are never funded or passed to the config automatically (LABELVAULT_TREASURY/BUYBACK stay explicit).
export const IDENTITY_ROLES = ["trainer", "reviewer-1", "reviewer-2", "reviewer-3", "mint", "treasury", "buyback"] as const;
export type IdentityRole = typeof IDENTITY_ROLES[number];
export type Identities = {
  dir: string;
  trainer: KeyPairSigner;
  reviewers: [KeyPairSigner, KeyPairSigner, KeyPairSigner];
  mint: KeyPairSigner;
  treasury: KeyPairSigner;
  buyback: KeyPairSigner;
  addresses: Record<IdentityRole, Address>;
};

export class IdentityError extends Error {}

const PRIVATE = 0o077;
const REPOSITORY = fileURLToPath(new URL("../../", import.meta.url));
const fileFor = (dir: string, role: IdentityRole) => join(dir, `${role}.json`);
const octal = (mode: number) => (mode & 0o777).toString(8).padStart(3, "0");
const exists = async (path: string) => lstat(path).then(() => true, (error: NodeJS.ErrnoException) => {
  if (error.code === "ENOENT") return false;
  throw error;
});

function privateDir(dirInput: string) {
  const dir = resolve(dirInput);
  const inside = relative(REPOSITORY, dir);
  if (inside === "" || (!inside.startsWith("..") && !isAbsolute(inside))) {
    throw new IdentityError(`Keep LABELVAULT_IDENTITY_DIR outside the repository (${REPOSITORY})`);
  }
  return dir;
}

async function assertPrivate(path: string, kind: "directory" | "file") {
  const stat = await lstat(path);
  if (stat.isSymbolicLink()) throw new IdentityError(`${path} must not be a symbolic link`);
  if (kind === "directory" ? !stat.isDirectory() : !stat.isFile()) throw new IdentityError(`${path} must be a ${kind}`);
  if (process.getuid && stat.uid !== process.getuid()) throw new IdentityError(`${path} must be owned by the current user`);
  if (stat.mode & PRIVATE) {
    const fix = kind === "directory" ? "700" : "600";
    throw new IdentityError(`${path} has mode ${octal(stat.mode)}; restrict it with chmod ${fix}`);
  }
}

export function parseKeypairBytes(text: string, label: string) {
  let value: unknown;
  try { value = JSON.parse(text); }
  catch { throw new IdentityError(`${label} is not valid JSON`); }
  if (!Array.isArray(value) || value.length !== 64 ||
      !value.every(byte => Number.isInteger(byte) && byte >= 0 && byte <= 255)) {
    throw new IdentityError(`${label} must be a JSON array of 64 bytes`);
  }
  return Uint8Array.from(value as number[]);
}

async function loadKeypair(path: string, role: IdentityRole) {
  await assertPrivate(path, "file");
  const bytes = parseKeypairBytes(await readFile(path, "utf8"), `${role}.json`);
  try { return await createKeyPairSignerFromBytes(bytes); }
  catch { throw new IdentityError(`${role}.json does not contain a matching Ed25519 keypair`); }
  finally { bytes.fill(0); }
}

function newKeypairBytes() {
  const jwk = generateKeyPairSync("ed25519").privateKey.export({ format: "jwk" });
  const seed = Buffer.from(jwk.d!, "base64url");
  const publicKey = Buffer.from(jwk.x!, "base64url");
  if (seed.length !== 32 || publicKey.length !== 32) throw new IdentityError("Ed25519 key generation failed");
  const bytes = [...seed, ...publicKey];
  seed.fill(0);
  return bytes;
}

/** Creates the directory (0700) and any missing keypair files (0600). Never overwrites a file. */
export async function createMissingIdentities(dirInput: string) {
  const dir = privateDir(dirInput);
  if (!await exists(dir)) {
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await chmod(dir, 0o700);
  }
  await assertPrivate(dir, "directory");
  const created: IdentityRole[] = [];
  for (const role of IDENTITY_ROLES) {
    const path = fileFor(dir, role);
    if (await exists(path)) continue;
    const bytes = newKeypairBytes();
    // "wx" fails if another process created the file first; the mode keeps it owner-only.
    await writeFile(path, JSON.stringify(bytes), { mode: 0o600, flag: "wx" });
    bytes.fill(0);
    created.push(role);
  }
  return { dir, created };
}

/** Loads every identity, refusing missing, malformed, mismatched, shared or loosely permissioned keys. */
export async function loadIdentities(dirInput: string, options: { exclude?: string[] } = {}): Promise<Identities> {
  const dir = privateDir(dirInput);
  if (!await exists(dir)) throw new IdentityError(`Identity directory ${dir} does not exist; run npm run identities:devnet`);
  await assertPrivate(dir, "directory");
  const missing = [];
  for (const role of IDENTITY_ROLES) if (!await exists(fileFor(dir, role))) missing.push(`${role}.json`);
  if (missing.length) throw new IdentityError(`Missing identities in ${dir}: ${missing.join(", ")}; run npm run identities:devnet`);
  const signers = await Promise.all(IDENTITY_ROLES.map(role => loadKeypair(fileFor(dir, role), role)));
  const [trainer, r1, r2, r3, mint, treasury, buyback] = signers;
  const addresses = Object.fromEntries(IDENTITY_ROLES.map((role, i) => [role, signers[i].address])) as Record<IdentityRole, Address>;
  const seen = new Set<string>(options.exclude ?? []);
  for (const role of IDENTITY_ROLES) {
    if (seen.has(addresses[role])) throw new IdentityError(`${role}.json reuses an address held by another role or the admin`);
    seen.add(addresses[role]);
  }
  return { dir, trainer, reviewers: [r1, r2, r3], mint, treasury, buyback, addresses };
}
