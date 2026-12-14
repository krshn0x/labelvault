// Deployment readiness for Cloudflare and Vercel. Never reads or prints secret values.
//   Static (before deploy):  npm run check:deploy
//   Live (after deploy):     LABELVAULT_SITE=https://… npm run check:deploy
// The live check signs in with a throwaway in-memory wallet (it holds no funds and signs no
// transaction), which proves the D1 binding and migrations, then makes one authenticated read,
// which proves SOLANA_RPC_URL is set, reachable and on devnet. It signs out afterwards.
import { readdir, readFile } from "node:fs/promises";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { generateKeyPairSigner, isAddress } from "@solana/kit";
import { authenticatedState, checkWorkerConfig } from "./deploy-config";
import { loadIdentities } from "./identity";
import { SiteError, siteClient } from "./site-client";
import { DEVNET_RPC, rpcFor } from "../shared/chain";
import { LABELVAULT_PROGRAM_ADDRESS } from "../shared/generated";

const web = fileURLToPath(new URL("..", import.meta.url));
const configPath = resolve(process.env.LABELVAULT_WORKER_CONFIG ?? resolve(web, "dist/server/wrangler.json"));
const results: { check: string; ok: boolean; detail?: string }[] = [];
const record = (check: string, ok: boolean, detail?: string) => results.push({ check, ok, ...(detail ? { detail } : {}) });

const vercel = process.argv.includes("--vercel");
let expectedMint: string | undefined;
if (vercel) {
  expectedMint = process.env.LABELVAULT_MINT;
  if (!process.env.LABELVAULT_SITE || !expectedMint || !isAddress(expectedMint)) {
    throw new Error("Set LABELVAULT_SITE and the expected public LABELVAULT_MINT for check:vercel");
  }
} else {
  const config = JSON.parse(await readFile(configPath, "utf8"));
  const migrationsDir = config.d1_databases?.find((db: { binding?: string }) => db.binding === "DB")?.migrations_dir;
  const sqlFiles = migrationsDir
    ? await readdir(resolve(dirname(configPath), migrationsDir)).then(files => files.filter(f => f.endsWith(".sql")), () => null)
    : null;
  const journal = JSON.parse(await readFile(resolve(web, "drizzle/meta/_journal.json"), "utf8")) as { entries: { tag: string }[] };
  const problems = checkWorkerConfig(config, { sqlFiles, journalTags: journal.entries.map(e => e.tag) });
  record("built Worker config", problems.length === 0, problems.join("; ") || `${config.name}, D1 ${config.d1_databases?.[0]?.database_name}, mint ${config.vars?.LABELVAULT_MINT}`);
  expectedMint = config.vars?.LABELVAULT_MINT;
}

// Optional: the identity directory's mint must be the expected deployment mint. Only addresses are compared.
const identityDir = process.env.LABELVAULT_IDENTITY_DIR;
if (identityDir) {
  try {
    const { addresses } = await loadIdentities(identityDir);
    record("LABELVAULT_MINT matches identity mint.json", expectedMint === addresses.mint, addresses.mint);
  } catch (error) {
    record("identity directory", false, error instanceof Error ? error.message : "could not load");
  }
}

const site = process.env.LABELVAULT_SITE;
if (site) {
  const rpc = rpcFor(DEVNET_RPC); // only needed by the client type; no transaction is sent
  const anonymous = siteClient(site, rpc);
  try {
    const identity = await anonymous.identity();
    record("deployed program", identity.program === LABELVAULT_PROGRAM_ADDRESS, identity.program);
    record("deployed LABELVAULT_MINT matches expected mint", identity.mint === expectedMint, identity.mint ?? "(unset)");
  } catch (error) {
    record("site reachable", false, error instanceof Error ? error.message : "request failed");
  }
  const visitor = siteClient(site, rpc);
  try {
    const signer = await generateKeyPairSigner();
    await visitor.signIn(signer, true);
    record("wallet sign-in, replay protection and D1", true);
    try {
      const state = await visitor.request<{ wallet: string | null; config?: unknown }>();
      const authenticated = authenticatedState(state, signer.address);
      record("Authenticated API RPC read succeeds", authenticated,
        authenticated ? undefined : "Expected the signed-in wallet and a protocol configuration response");
      if (authenticated) record("protocol config", true, state.config ? "initialized" : "not initialized yet");
    } catch (error) {
      const status = error instanceof SiteError ? error.code : 0;
      record("Authenticated API RPC read succeeds", false, status === 503
        ? "API returned 503: check the Devnet RPC, D1 access and server logs"
        : `API returned ${status || "an error"}`);
    }
    await visitor.request({ op: "signOut" });
    record("wallet sign-out", (await visitor.request<{ wallet: string | null }>()).wallet === null);
  } catch (error) {
    const status = error instanceof SiteError ? error.code : 0;
    record("wallet session and D1", false,
      status === 403 ? "403: check the site origin and deployment protection"
        : `${status || "request failed"}: check D1 credentials or binding and verify the migrations`);
  }
}

for (const result of results) console.log(`${result.ok ? "PASS" : "FAIL"}  ${result.check}${result.detail ? ` — ${result.detail}` : ""}`);
if (!site) console.log("INFO  set LABELVAULT_SITE to the deployed URL to run the live checks");
if (results.some(result => !result.ok)) process.exitCode = 1;
