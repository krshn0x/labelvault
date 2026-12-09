import assert from "node:assert/strict";
import test from "node:test";
import { chmod, mkdtemp, readFile, rm, stat, symlink, unlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { getAddressDecoder } from "@solana/kit";
import { IDENTITY_ROLES, IdentityError, createMissingIdentities, loadIdentities, parseKeypairBytes } from "./identity";

async function withDir(run: (dir: string) => Promise<void>) {
  const root = await mkdtemp(join(tmpdir(), "labelvault-identity-"));
  try { await run(join(root, "devnet")); }
  finally { await rm(root, { recursive: true, force: true }); }
}
const rejectsWith = (pattern: RegExp) => (error: unknown) => error instanceof IdentityError && pattern.test(error.message);

test("missing identities are created owner-only, loaded, and never overwritten", () => withDir(async dir => {
  const first = await createMissingIdentities(dir);
  assert.deepEqual(first.created, [...IDENTITY_ROLES]);
  assert.equal((await stat(dir)).mode & 0o777, 0o700);
  const contents = new Map<string, string>();
  for (const role of IDENTITY_ROLES) {
    const path = join(dir, `${role}.json`);
    assert.equal((await stat(path)).mode & 0o777, 0o600);
    contents.set(role, await readFile(path, "utf8"));
  }
  const ids = await loadIdentities(dir);
  assert.equal(new Set(Object.values(ids.addresses)).size, IDENTITY_ROLES.length);
  assert.equal(ids.reviewers.length, 3);
  // solana-keygen layout: the last 32 bytes are the public key.
  const bytes = parseKeypairBytes(contents.get("trainer")!, "trainer.json");
  assert.equal(getAddressDecoder().decode(bytes.subarray(32)), ids.trainer.address);
  const second = await createMissingIdentities(dir);
  assert.deepEqual(second.created, []);
  for (const role of IDENTITY_ROLES) assert.equal(await readFile(join(dir, `${role}.json`), "utf8"), contents.get(role));
  assert.deepEqual((await loadIdentities(dir)).addresses, ids.addresses);
}));

test("a missing directory or keypair is reported without creating anything", () => withDir(async dir => {
  await assert.rejects(loadIdentities(dir), rejectsWith(/does not exist/));
  await createMissingIdentities(dir);
  await unlink(join(dir, "reviewer-2.json"));
  await unlink(join(dir, "mint.json"));
  await assert.rejects(loadIdentities(dir), rejectsWith(/reviewer-2\.json, mint\.json/));
  await assert.rejects(stat(join(dir, "mint.json")));
  assert.deepEqual((await createMissingIdentities(dir)).created, ["reviewer-2", "mint"]);
}));

test("malformed or mismatched keypairs are rejected", () => withDir(async dir => {
  await createMissingIdentities(dir);
  const path = join(dir, "reviewer-1.json");
  const valid = JSON.parse(await readFile(path, "utf8")) as number[];
  const cases: [string, RegExp][] = [
    ["not json", /not valid JSON/],
    [JSON.stringify(valid.slice(0, 32)), /64 bytes/],
    [JSON.stringify([...valid.slice(0, 63), 256]), /64 bytes/],
    [JSON.stringify({ secretKey: valid }), /64 bytes/],
    [JSON.stringify([...valid.slice(0, 63), valid[63] ^ 1]), /matching Ed25519 keypair/],
  ];
  for (const [text, pattern] of cases) {
    await writeFile(path, text, { mode: 0o600 });
    await assert.rejects(loadIdentities(dir), rejectsWith(pattern), text.slice(0, 20));
  }
  await writeFile(path, await readFile(join(dir, "trainer.json"), "utf8"), { mode: 0o600 });
  await assert.rejects(loadIdentities(dir), rejectsWith(/reuses an address/));
}));

test("loose permissions, symbolic links and the admin's own key are refused", () => withDir(async dir => {
  await createMissingIdentities(dir);
  const trainer = join(dir, "trainer.json");
  await chmod(trainer, 0o644);
  await assert.rejects(loadIdentities(dir), rejectsWith(/mode 644.*chmod 600/));
  await chmod(trainer, 0o600);
  await chmod(dir, 0o755);
  await assert.rejects(loadIdentities(dir), rejectsWith(/mode 755.*chmod 700/));
  await assert.rejects(createMissingIdentities(dir), rejectsWith(/chmod 700/));
  await chmod(dir, 0o700);
  const mint = join(dir, "mint.json");
  const copy = join(dir, "..", "mint-copy.json");
  await writeFile(copy, await readFile(mint, "utf8"), { mode: 0o600 });
  await unlink(mint);
  await symlink(copy, mint);
  await assert.rejects(loadIdentities(dir), rejectsWith(/symbolic link/));
  await unlink(mint);
  await writeFile(mint, await readFile(copy, "utf8"), { mode: 0o600 });
  const ids = await loadIdentities(dir);
  await assert.rejects(loadIdentities(dir, { exclude: [ids.trainer.address] }), rejectsWith(/reuses an address/));
}));

test("identity directories inside the repository are refused", async () => {
  const inside = new URL("../../.demo/identities", import.meta.url).pathname;
  await assert.rejects(createMissingIdentities(inside), rejectsWith(/outside the repository/));
  await assert.rejects(loadIdentities(new URL("../", import.meta.url).pathname), rejectsWith(/outside the repository/));
});

const LEGACY_ROLES = ["trainer", "reviewer-1", "reviewer-2", "reviewer-3", "mint"];

test("a five-identity directory gains treasury and buyback without touching existing keys", () => withDir(async dir => {
  await createMissingIdentities(dir);
  for (const role of ["treasury", "buyback"]) await unlink(join(dir, `${role}.json`));
  const original = new Map<string, string>();
  for (const role of LEGACY_ROLES) original.set(role, await readFile(join(dir, `${role}.json`), "utf8"));
  await assert.rejects(loadIdentities(dir), rejectsWith(/treasury\.json, buyback\.json/));
  assert.deepEqual((await createMissingIdentities(dir)).created, ["treasury", "buyback"]);
  for (const role of LEGACY_ROLES) assert.equal(await readFile(join(dir, `${role}.json`), "utf8"), original.get(role), role);
  for (const role of ["treasury", "buyback"]) assert.equal((await stat(join(dir, `${role}.json`))).mode & 0o777, 0o600);
  const ids = await loadIdentities(dir);
  assert.equal(ids.treasury.address, ids.addresses.treasury);
  assert.equal(ids.buyback.address, ids.addresses.buyback);
  assert.notEqual(ids.treasury.address, ids.buyback.address);
  assert.deepEqual((await createMissingIdentities(dir)).created, []);
}));

test("an existing treasury or buyback key is kept, never regenerated", () => withDir(async dir => {
  const donor = `${dir}-donor`;
  await createMissingIdentities(donor);
  await createMissingIdentities(dir);
  await unlink(join(dir, "treasury.json"));
  const chosen = await readFile(join(donor, "trainer.json"), "utf8");
  await writeFile(join(dir, "treasury.json"), chosen, { mode: 0o600 });
  assert.deepEqual((await createMissingIdentities(dir)).created, []);
  assert.equal(await readFile(join(dir, "treasury.json"), "utf8"), chosen);
  assert.equal((await loadIdentities(dir)).treasury.address, (await loadIdentities(donor)).trainer.address);
  await rm(donor, { recursive: true, force: true });
}));

test("payout identities follow the same permission, uniqueness and admin rules", () => withDir(async dir => {
  await createMissingIdentities(dir);
  const buyback = join(dir, "buyback.json");
  await chmod(buyback, 0o640);
  await assert.rejects(loadIdentities(dir), rejectsWith(/buyback\.json has mode 640/));
  await chmod(buyback, 0o600);
  const ids = await loadIdentities(dir);
  await assert.rejects(loadIdentities(dir, { exclude: [ids.treasury.address] }), rejectsWith(/treasury\.json reuses an address/));
  const original = await readFile(buyback, "utf8");
  await writeFile(buyback, await readFile(join(dir, "reviewer-1.json"), "utf8"), { mode: 0o600 });
  await assert.rejects(loadIdentities(dir), rejectsWith(/buyback\.json reuses an address/));
  await writeFile(buyback, original, { mode: 0o600 });
}));
