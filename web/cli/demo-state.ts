import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Public record of the two-session devnet demo. It holds addresses, synthetic task text,
// signatures and verification results only. Keypairs stay in LABELVAULT_IDENTITY_DIR.
export type DemoSubmission = { taskIndex: number; submission: string; answer: string; settlesAfter: string | null };
export type DemoTransaction = { session: 1 | 2; label: string; signature: string; at: string };
export type SeedCheckpoint = { campaignId: string; drafts: Record<string, { id: string; fingerprint: string }> };
export type DemoState = {
  version: 1;
  network: "devnet";
  genesisHash: string;
  program: string;
  config: string;
  admin: string;
  treasury: string | null;
  buyback: string | null;
  windowSeconds: number | null;
  mint: string;
  identities: { trainer: string; reviewers: string[] };
  site: string | null;
  pendingSeed?: SeedCheckpoint;
  campaign: null | { address: string; campaignId: string; taskCount: number; escrow: string; submissions: DemoSubmission[] };
  transactions: DemoTransaction[];
  finish: null | Record<string, unknown>;
};

export class DemoStateError extends Error {}

export const demoStatePath = (override = process.env.LABELVAULT_DEMO_STATE) =>
  override ? resolve(override) : fileURLToPath(new URL("../../.demo/devnet.json", import.meta.url));

/** SQLite releases this process lock even if the CLI is killed between transactions. */
export async function lockDemoState(path: string) {
  await mkdir(dirname(path), { recursive: true });
  const { DatabaseSync } = await import("node:sqlite");
  const lock = new DatabaseSync(path + ".lock");
  try {
    lock.exec("BEGIN IMMEDIATE");
  } catch (error) {
    lock.close();
    throw new DemoStateError(`Cannot lock demo state at ${path}: ${String(error)}`);
  }
  process.once("exit", () => lock.close());
}

/** Rejects anything shaped like key material: a run of 32 or more small integers. */
export function assertPublic(value: unknown, path = "state"): void {
  if (Array.isArray(value)) {
    if (value.length >= 32 && value.every(item => Number.isInteger(item) && item >= 0 && item <= 255)) {
      throw new DemoStateError(`${path} looks like key material and cannot be written to the public demo state`);
    }
    value.forEach((item, i) => assertPublic(item, `${path}[${i}]`));
  } else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) assertPublic(item, `${path}.${key}`);
  }
}

export async function readState(path: string): Promise<DemoState | null> {
  let text: string;
  try { text = await readFile(path, "utf8"); }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const state = JSON.parse(text) as DemoState;
  if (state?.version !== 1 || state.network !== "devnet" || !Array.isArray(state.transactions)) {
    throw new DemoStateError(`${path} is not a LabelVault devnet demo state file`);
  }
  return state;
}

export async function writeState(path: string, state: DemoState) {
  assertPublic(state);
  const text = JSON.stringify(state, (_, v) => typeof v === "bigint" ? v.toString() : v, 2) + "\n";
  await mkdir(dirname(path), { recursive: true });
  const temporary = `${path}.${process.pid}.tmp`;
  await writeFile(temporary, text, { mode: 0o644 });
  await rename(temporary, path);
}

/** Appends each confirmed signature and persists immediately, so an interrupted run keeps its evidence. */
export function recorder(path: string, state: DemoState, session: 1 | 2) {
  let pending = Promise.resolve();
  return (label: string, signature: string) => {
    state.transactions.push({ session, label, signature, at: new Date().toISOString() });
    pending = pending.then(() => writeState(path, state));
    return pending;
  };
}

/** Session 2 must load exactly the identities, admin and mint that session 1 used. */
export function assertSameIdentities(state: DemoState, actual: {
  admin: string; mint: string; trainer: string; reviewers: string[];
}) {
  const mismatches = [];
  if (state.admin !== actual.admin) mismatches.push("admin keypair");
  if (state.mint !== actual.mint) mismatches.push("mint");
  if (state.identities.trainer !== actual.trainer) mismatches.push("trainer");
  if (state.identities.reviewers.length !== actual.reviewers.length ||
      state.identities.reviewers.some((reviewer, i) => reviewer !== actual.reviewers[i])) mismatches.push("reviewers");
  if (mismatches.length) {
    throw new DemoStateError(`The loaded identities differ from the demo state (${mismatches.join(", ")}); check LABELVAULT_IDENTITY_DIR and LABELVAULT_KEYPAIR`);
  }
}
