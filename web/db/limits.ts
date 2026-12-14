import { sql } from "drizzle-orm";
import { getDb } from "#vault-db";

type Db = ReturnType<typeof getDb>;
export class CapacityError extends Error {}
export const DRAFT_TTL = 7 * 24 * 60 * 60 * 1000;
export const MAX_DRAFTS = 32;

// Each limit is enforced by one SQLite write, including under concurrent requests.
export async function rateLimit(db: Db, key: string, limit: number, windowMs: number, now = Date.now()) {
  await db.run(sql`DELETE FROM api_rate_limits WHERE expires <= ${now}`);
  const rows = await db.all(sql`INSERT INTO api_rate_limits (key, count, expires)
    SELECT ${key}, 1, ${now + windowMs}
    WHERE (SELECT count(*) FROM api_rate_limits) < 2048
    ON CONFLICT(key) DO UPDATE SET count = count + 1
    WHERE count < ${limit}
    RETURNING key`);
  if (!rows.length) throw new CapacityError("Too many requests. Try again after the current rate window.");
}

export async function cleanup(db: Db, now = Date.now()) {
  await db.run(sql`DELETE FROM vault_content WHERE published IS NULL AND created < ${now - DRAFT_TTL}`);
  await db.run(sql`DELETE FROM wallet_challenges WHERE expires <= ${now}`);
  await db.run(sql`DELETE FROM wallet_sessions WHERE expires <= ${now}`);
  await db.run(sql`DELETE FROM reviewer_requests WHERE created < ${now - DRAFT_TTL}`);
}

export async function insertDraft(db: Db, row: {
  id: string; kind: string; account: string; campaign: string; taskIndex: number | null;
  author: string; fingerprint: string; salt: string; body: string; created: number;
}) {
  const { id, kind, account, campaign, taskIndex, author, fingerprint, salt, body, created } = row;
  const result = await db.all(sql`INSERT INTO vault_content
    (id, kind, account, campaign, task_index, author, fingerprint, salt, body, created)
    SELECT ${id}, ${kind}, ${account}, ${campaign}, ${taskIndex}, ${author}, ${fingerprint}, ${salt}, ${body}, ${created}
    WHERE (SELECT count(*) FROM vault_content WHERE author = ${author} AND published IS NULL) < ${MAX_DRAFTS}
      AND (SELECT count(*) FROM vault_content WHERE author = ${author}) < 512
      AND (SELECT coalesce(sum(length(CAST(body AS BLOB))), 0) FROM vault_content WHERE author = ${author})
        + length(CAST(${body} AS BLOB)) <= 2097152
      AND (SELECT count(*) FROM vault_content) < 10000
      AND (SELECT coalesce(sum(length(CAST(body AS BLOB))), 0) FROM vault_content)
        + length(CAST(${body} AS BLOB)) <= 262144000
    RETURNING id`);
  if (!result.length) throw new CapacityError("Content quota reached. Discard unused drafts or contact the operator.");
}
