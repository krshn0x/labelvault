import { isAddress } from "@solana/kit";

// Cloudflare deployment profile for the hosted devnet demo. Opt-in at build time with
// LABELVAULT_DEPLOY=cloudflare; without it the build keeps the local/Sites placeholder binding.
// SOLANA_RPC_URL is a Worker secret: it is never read here and must never appear in the config.
export const CLOUDFLARE_WORKER_NAME = "labelvault-devnet";
export const CLOUDFLARE_D1_NAME = "labelvault-devnet";
export const D1_BINDING = "DB";
export const PLACEHOLDER_D1_ID = "00000000-0000-4000-8000-000000000000";
export const EXPECTED_MIGRATIONS = ["0000_sour_eternals.sql", "0001_special_ulik.sql", "0002_security_limits.sql"];
export const PUBLIC_VARS = ["LABELVAULT_MINT"];
export const SECRET_NAMES = ["SOLANA_RPC_URL"];

export class DeployConfigError extends Error {}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const CREDENTIAL = /api[-_]?key|access[-_]?token|secret|password|helius-rpc|quiknode|alchemy\.com|rpcpool|[?&](key|token)=/i;

/** Returns the Cloudflare overrides for the build, or null when the Cloudflare profile is off. */
export function cloudflareDeployConfig(env: Record<string, string | undefined>, migrationsDir: string) {
  if (env.LABELVAULT_DEPLOY === undefined || env.LABELVAULT_DEPLOY === "") return null;
  if (env.LABELVAULT_DEPLOY !== "cloudflare") throw new DeployConfigError(`Unknown LABELVAULT_DEPLOY ${env.LABELVAULT_DEPLOY}`);
  const problems = [];
  const databaseId = env.LABELVAULT_D1_DATABASE_ID ?? "";
  if (!UUID.test(databaseId) || databaseId === PLACEHOLDER_D1_ID) {
    problems.push("LABELVAULT_D1_DATABASE_ID must be the database_id printed by `wrangler d1 create`");
  }
  const mint = env.LABELVAULT_MINT ?? "";
  if (!isAddress(mint)) problems.push("LABELVAULT_MINT must be the demo mint address from `npm run identities:devnet`");
  if (problems.length) throw new DeployConfigError(problems.join("; "));
  return {
    name: CLOUDFLARE_WORKER_NAME,
    vars: { LABELVAULT_MINT: mint },
    d1: { binding: D1_BINDING, database_name: CLOUDFLARE_D1_NAME, database_id: databaseId, migrations_dir: migrationsDir },
  };
}

type WorkerConfig = {
  name?: string; main?: string; compatibility_flags?: string[]; vars?: Record<string, unknown>;
  d1_databases?: { binding?: string; database_name?: string; database_id?: string; migrations_dir?: string }[];
  assets?: { directory?: string };
};

function findCredentials(value: unknown, path: string, out: string[]) {
  if (typeof value === "string") { if (CREDENTIAL.test(value)) out.push(`${path} looks like a credential`); return; }
  if (Array.isArray(value)) { value.forEach((item, i) => findCredentials(item, `${path}[${i}]`, out)); return; }
  if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      if (SECRET_NAMES.includes(key)) out.push(`${path}.${key} must be a Worker secret, not config`);
      findCredentials(item, `${path}.${key}`, out);
    }
  }
}

/** Static readiness of a built Worker config. Never inspects or prints secret values. */
export function checkWorkerConfig(config: WorkerConfig, migrations: { sqlFiles: string[] | null; journalTags: string[] }) {
  const problems: string[] = [];
  if (config.name !== CLOUDFLARE_WORKER_NAME) problems.push(`Worker name is ${config.name}; build with LABELVAULT_DEPLOY=cloudflare`);
  if (!config.compatibility_flags?.includes("nodejs_compat")) problems.push("nodejs_compat compatibility flag is missing");
  const databases = (config.d1_databases ?? []).filter(db => db.binding === D1_BINDING);
  if (databases.length !== 1) problems.push(`Exactly one D1 binding named ${D1_BINDING} is required`);
  const db = databases[0];
  if (db) {
    if (!db.database_id || !UUID.test(db.database_id) || db.database_id === PLACEHOLDER_D1_ID) problems.push("D1 database_id is the placeholder or invalid");
    if (db.database_name !== CLOUDFLARE_D1_NAME) problems.push(`D1 database_name should be ${CLOUDFLARE_D1_NAME}`);
    if (!db.migrations_dir) problems.push("D1 migrations_dir is not set");
  }
  const varNames = Object.keys(config.vars ?? {}).sort();
  if (JSON.stringify(varNames) !== JSON.stringify(PUBLIC_VARS)) problems.push(`Worker vars must be exactly ${PUBLIC_VARS.join(", ")} (found ${varNames.join(", ") || "none"})`);
  const mint = config.vars?.LABELVAULT_MINT;
  if (typeof mint !== "string" || !isAddress(mint)) problems.push("LABELVAULT_MINT is not a Solana address");
  if (migrations.sqlFiles === null) problems.push("D1 migrations_dir does not exist");
  else if (JSON.stringify([...migrations.sqlFiles].sort()) !== JSON.stringify(EXPECTED_MIGRATIONS)) {
    problems.push(`Migrations must be exactly ${EXPECTED_MIGRATIONS.join(", ")} (found ${migrations.sqlFiles.join(", ") || "none"})`);
  }
  const journal = migrations.journalTags.map(tag => `${tag}.sql`);
  if (JSON.stringify(journal) !== JSON.stringify(EXPECTED_MIGRATIONS)) problems.push("drizzle/meta/_journal.json does not match the migration files");
  findCredentials(config, "config", problems);
  return problems;
}

// The public GET also returns 200 when a proxy drops the session cookie.
export function authenticatedState(state: { wallet: string | null; config?: unknown }, wallet: string) {
  return state.wallet === wallet && (state.config === null ||
    (typeof state.config === "object" && !Array.isArray(state.config) && "admin" in state.config));
}
