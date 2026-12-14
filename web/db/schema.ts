import { sql } from "drizzle-orm";
import { sqliteTable, text, integer, index, uniqueIndex } from "drizzle-orm/sqlite-core";

export const rateLimits = sqliteTable("api_rate_limits", {
  key: text().primaryKey(), count: integer().notNull(), expires: integer().notNull(),
}, t => [index("api_rate_expiry").on(t.expires)]);

export const challenges = sqliteTable("wallet_challenges", {
  id: text().primaryKey(),
  wallet: text().notNull(),
  message: text().notNull(),
  expires: integer().notNull(),
}, (t) => [index("challenge_expiry").on(t.expires), index("challenge_wallet_expiry").on(t.wallet, t.expires)]);

export const sessions = sqliteTable("wallet_sessions", {
  digest: text().primaryKey(),
  wallet: text().notNull(),
  expires: integer().notNull(),
}, (t) => [index("session_expiry").on(t.expires)]);

export const content = sqliteTable("vault_content", {
  id: text().primaryKey(),
  kind: text().notNull(),
  account: text().notNull(),
  campaign: text().notNull(),
  taskIndex: integer("task_index"),
  author: text().notNull(),
  fingerprint: text().notNull(),
  salt: text().notNull(),
  body: text().notNull(),
  created: integer().notNull(),
  published: integer(),
}, (t) => [
  index("content_campaign").on(t.campaign, t.kind, t.published),
  index("content_author").on(t.author, t.published),
  index("content_author_created").on(t.author, t.created),
  index("content_unpublished_created").on(t.created).where(sql`${t.published} is null`),
  uniqueIndex("content_published_account").on(t.kind, t.account).where(sql`${t.published} is not null`),
]);

export const reviewerRequests = sqliteTable("reviewer_requests", {
  wallet: text().primaryKey(),
  created: integer().notNull(),
});
