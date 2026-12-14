import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { generateKeyPairSigner } from "@solana/kit";
import { GET, POST } from "../app/api/vault/route";
import { getDb } from "#vault-db";
import { CapacityError, cleanup, insertDraft, MAX_DRAFTS, rateLimit } from "../db/limits";
import { sql } from "drizzle-orm";
import { sessions } from "../db/schema";
import { EXPECTED_MIGRATIONS } from "./deploy-config";

const origin = "https://labelvault.example";
function post(payload: object, site = origin, cookie = "") {
  return POST(new Request(site + "/api/vault", {
    method: "POST",
    headers: { Origin: site, "Content-Type": "application/json", Cookie: cookie },
    body: JSON.stringify(payload),
  }));
}

test("Next.js serves the public identity without D1 and fails closed on storage errors", async t => {
  delete process.env.CLOUDFLARE_API_TOKEN;
  const identity = await GET(new Request(origin + "/api/vault"));
  assert.equal(identity.status, 200);
  assert.equal((await identity.json() as { wallet: unknown }).wallet, null);
  await assert.rejects(getDb().select().from(sessions).execute());
  Object.assign(process.env, { CLOUDFLARE_API_TOKEN: "test", CLOUDFLARE_ACCOUNT_ID: "account", LABELVAULT_D1_DATABASE_ID: "database" });
  t.mock.method(globalThis, "fetch", async () => Response.json({ success: true, result: [{ success: false }] }));
  await assert.rejects(getDb().select().from(sessions).execute());
});

test("Vercel enforces wallet sessions, atomic rate and draft quotas, byte limits and draft cleanup", async t => {
  const db = new DatabaseSync(":memory:");
  t.after(() => db.close());
  for (const file of EXPECTED_MIGRATIONS) db.exec(readFileSync(new URL("../drizzle/" + file, import.meta.url), "utf8"));
  Object.assign(process.env, { CLOUDFLARE_API_TOKEN: "test", CLOUDFLARE_ACCOUNT_ID: "account", LABELVAULT_D1_DATABASE_ID: "database" });
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(url, "https://api.cloudflare.com/client/v4/accounts/account/d1/database/database/raw");
    assert.equal(new Headers(options.headers).get("Authorization"), "Bearer test");
    assert.equal(options.cache, "no-store");
    const { sql, params } = JSON.parse(String(options.body));
    const rows = db.prepare(sql).all(...params).map(row => Object.values(row));
    return Response.json({ success: true, result: [{ success: true, results: { rows } }] });
  });
  const signer = await generateKeyPairSigner();
  const local = "http://127.0.0.1:18778";
  const localChallenge = (site: string) => POST(new Request("http://localhost:18778/api/vault", {
    method: "POST", headers: { Origin: site, Host: "127.0.0.1:18778", "Content-Type": "application/json" },
    body: JSON.stringify({ op: "challenge", wallet: signer.address }),
  }));
  assert.equal((await localChallenge("http://localhost:18778")).status, 403);
  assert.equal((await localChallenge(local)).status, 200);
  const challenge = await post({ op: "challenge", wallet: signer.address });
  assert.equal(challenge.status, 200);
  const { id, message } = await challenge.json() as { id: string; message: string };
  const bytes = await crypto.subtle.sign("Ed25519", signer.keyPair.privateKey, new TextEncoder().encode(message));
  const signIn = { op: "signIn", id, signature: Buffer.from(bytes).toString("base64") };
  assert.equal((await post(signIn, "https://other.example")).status, 401);
  const result = await post(signIn);
  assert.equal(result.status, 200);
  const cookie = result.headers.get("Set-Cookie") ?? "";
  assert.match(cookie, /^__Host-labelvault=.*HttpOnly; SameSite=Strict;.*Secure$/);
  assert.equal((await post(signIn)).status, 401);
  assert.equal((await getDb().select().from(sessions))[0].wallet, signer.address);
  assert.equal((await post({ op: "signOut" }, origin, cookie.split(";")[0])).status, 200);
  assert.deepEqual(await getDb().select().from(sessions), []);
  const store = getDb();
  const attempts = await Promise.allSettled(Array.from({ length: 8 }, () => rateLimit(store, "test-rate", 2, 1000, 100)));
  assert.equal(attempts.filter(r => r.status === "fulfilled").length, 2);
  await rateLimit(store, "test-rate", 2, 1000, 1101);
  const base = { kind: "answer", account: "task", campaign: "campaign", taskIndex: 0,
    author: signer.address, fingerprint: "hash", salt: "salt", body: "answer", created: Date.now() };
  const writes = await Promise.allSettled(Array.from({ length: MAX_DRAFTS + 8 }, (_, i) => insertDraft(store, { ...base, id: "draft-" + i })));
  assert.equal(writes.filter(r => r.status === "fulfilled").length, MAX_DRAFTS);
  await assert.rejects(insertDraft(store, { ...base, id: "overflow" }), CapacityError);
  await assert.rejects(insertDraft(store, { ...base, id: "bytes", author: "other", body: "x".repeat(2097153) }), CapacityError);
  await store.run(sql`UPDATE vault_content SET published = 1 WHERE id = 'draft-0'`);
  await cleanup(store, Date.now() + 8 * 86400000);
  const remaining = await store.all(sql`SELECT id FROM vault_content`);
  assert.equal(remaining.length, 1, "cleanup keeps published content and removes stale drafts");
  const oversized = await POST(new Request(origin + "/api/vault", { method: "POST", headers: { Origin: origin,
    "Content-Type": "application/json" }, body: "x".repeat(450001) }));
  assert.equal(oversized.status, 413);
});
