import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { getAddressEncoder } from "@solana/kit";
import { LABELVAULT_PROGRAM_ADDRESS } from "../shared/generated";
import { programDataPda } from "../shared/chain";
import { authenticatedState, EXPECTED_MIGRATIONS } from "./deploy-config";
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

test("deployment check rejects anonymous, malformed and wrong-wallet responses", () => {
  assert(!authenticatedState({ wallet: null }, "a"));
  assert(!authenticatedState({ wallet: "a" }, "a"));
  assert(!authenticatedState({ wallet: "b", config: null }, "a"));
  assert(!authenticatedState({ wallet: "a", config: {} }, "a"));
  assert(authenticatedState({ wallet: "a", config: null }, "a"));
  assert(authenticatedState({ wallet: "a", config: { admin: "b" } }, "a"));
});

test("migration 0002 preserves existing D1 records and publication uniqueness", t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  const apply = (index: number) => db.exec(readFileSync(new URL("../drizzle/" + EXPECTED_MIGRATIONS[index], import.meta.url), "utf8"));
  apply(0);
  apply(1);
  db.exec(`
    INSERT INTO wallet_challenges VALUES ('ch','a','msg',123);
    INSERT INTO wallet_sessions VALUES ('digest','a',123);
    INSERT INTO reviewer_requests VALUES ('b',123);
    INSERT INTO vault_content VALUES
      ('draft','answer','acct','c',0,'a','fp','salt','draft body',100,NULL),
      ('pub','answer','acct','c',0,'a','fp','salt','published body',100,101);
  `);
  const snapshot = () => ["wallet_challenges", "wallet_sessions", "reviewer_requests", "vault_content"]
    .map(table => db.prepare(`SELECT * FROM ${table} ORDER BY rowid`).all());
  const before = snapshot();
  apply(2);
  assert.deepEqual(snapshot(), before);
  assert.throws(() => db.exec("UPDATE vault_content SET published=102 WHERE id='draft'"), /UNIQUE/);
  db.exec("INSERT INTO api_rate_limits VALUES ('test',1,123)");
  const indexes = db.prepare("SELECT name FROM sqlite_schema WHERE type='index'").all().map(row => row.name);
  for (const name of ["api_rate_expiry", "challenge_wallet_expiry", "content_author_created", "content_unpublished_created"]) {
    assert(indexes.includes(name), name);
  }
  assert.equal(db.prepare("PRAGMA integrity_check").get()?.integrity_check, "ok");
});
