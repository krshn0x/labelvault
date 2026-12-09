import assert from "node:assert/strict";
import test from "node:test";
import { CLOUDFLARE_D1_NAME, CLOUDFLARE_WORKER_NAME, DeployConfigError, EXPECTED_MIGRATIONS, PLACEHOLDER_D1_ID,
  checkWorkerConfig, cloudflareDeployConfig } from "./deploy-config";

const DATABASE_ID = "11111111-2222-4333-8444-555555555555";
const MINT = "So11111111111111111111111111111111111111112";
const migrations = { sqlFiles: [...EXPECTED_MIGRATIONS], journalTags: EXPECTED_MIGRATIONS.map(f => f.replace(/\.sql$/, "")) };
const good = () => ({
  name: CLOUDFLARE_WORKER_NAME, main: "index.js", compatibility_flags: ["nodejs_compat"],
  vars: { LABELVAULT_MINT: MINT } as Record<string, unknown>,
  d1_databases: [{ binding: "DB", database_name: CLOUDFLARE_D1_NAME, database_id: DATABASE_ID, migrations_dir: "/repo/web/drizzle" }],
  assets: { directory: "../client" },
});

test("the Cloudflare profile is opt-in and leaves local and Sites builds unchanged", () => {
  assert.equal(cloudflareDeployConfig({}, "/d"), null);
  assert.equal(cloudflareDeployConfig({ LABELVAULT_DEPLOY: "" }, "/d"), null);
  assert.throws(() => cloudflareDeployConfig({ LABELVAULT_DEPLOY: "pages" }, "/d"), DeployConfigError);
});

test("the Cloudflare profile requires a real D1 id and a mint, and never carries the RPC secret", () => {
  for (const [id, mint] of [[undefined, MINT], [PLACEHOLDER_D1_ID, MINT], ["not-a-uuid", MINT], [DATABASE_ID, undefined], [DATABASE_ID, "https://x"]]) {
    assert.throws(() => cloudflareDeployConfig({ LABELVAULT_DEPLOY: "cloudflare", LABELVAULT_D1_DATABASE_ID: id, LABELVAULT_MINT: mint }, "/d"), DeployConfigError);
  }
  const profile = cloudflareDeployConfig({ LABELVAULT_DEPLOY: "cloudflare", LABELVAULT_D1_DATABASE_ID: DATABASE_ID,
    LABELVAULT_MINT: MINT, SOLANA_RPC_URL: "https://devnet.example/?api-key=hidden" }, "/repo/web/drizzle");
  assert.deepEqual(profile, { name: CLOUDFLARE_WORKER_NAME, vars: { LABELVAULT_MINT: MINT },
    d1: { binding: "DB", database_name: CLOUDFLARE_D1_NAME, database_id: DATABASE_ID, migrations_dir: "/repo/web/drizzle" } });
  assert(!JSON.stringify(profile).includes("hidden"));
});

test("a correct built config passes the static readiness check", () => {
  assert.deepEqual(checkWorkerConfig(good(), migrations), []);
});

test("placeholder databases, missing bindings and wrong names are reported", () => {
  const placeholder = good();
  placeholder.d1_databases[0].database_id = PLACEHOLDER_D1_ID;
  assert.match(checkWorkerConfig(placeholder, migrations).join(), /placeholder/);
  assert.match(checkWorkerConfig({ ...good(), d1_databases: [] }, migrations).join(), /Exactly one D1 binding named DB/);
  assert.match(checkWorkerConfig({ ...good(), name: "site-creator-vinext-starter" }, migrations).join(), /LABELVAULT_DEPLOY=cloudflare/);
  assert.match(checkWorkerConfig({ ...good(), compatibility_flags: [] }, migrations).join(), /nodejs_compat/);
});

test("the RPC secret or any credential in the config fails the check without echoing it", () => {
  const leaked = good();
  leaked.vars.SOLANA_RPC_URL = "https://devnet.example/?api-key=hidden-value";
  const problems = checkWorkerConfig(leaked, migrations).join();
  assert.match(problems, /must be exactly LABELVAULT_MINT/);
  assert.match(problems, /SOLANA_RPC_URL must be a Worker secret/);
  assert(!problems.includes("hidden-value"));
  const elsewhere = { ...good(), routes: ["https://x.example/?token=abc"] };
  assert.match(checkWorkerConfig(elsewhere, migrations).join(), /looks like a credential/);
  assert.match(checkWorkerConfig({ ...good(), vars: { LABELVAULT_MINT: "nope" } }, migrations).join(), /not a Solana address/);
});

test("migrations must be exactly 0000 and 0001, matching the Drizzle journal", () => {
  assert.match(checkWorkerConfig(good(), { ...migrations, sqlFiles: null }).join(), /does not exist/);
  assert.match(checkWorkerConfig(good(), { ...migrations, sqlFiles: [EXPECTED_MIGRATIONS[0]] }).join(), /exactly 0000/);
  assert.match(checkWorkerConfig(good(), { ...migrations, sqlFiles: [...EXPECTED_MIGRATIONS, "0002_new.sql"] }).join(), /exactly 0000/);
  assert.match(checkWorkerConfig(good(), { ...migrations, journalTags: ["0000_sour_eternals"] }).join(), /_journal\.json/);
});
