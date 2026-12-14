// Next.js runs in Node. The workerd package import selects ./index.ts on Cloudflare.
import { drizzle } from "drizzle-orm/sqlite-proxy";
import { z } from "zod";
import * as schema from "./schema";

export const env = process.env;

const rawResponse = z.object({
  success: z.literal(true),
  result: z.tuple([z.object({
    success: z.literal(true),
    results: z.unknown(),
  })]),
});

export function getDb() {
  // Resolve credentials only when a query runs. The public homepage needs no D1 access.
  return drizzle(async (sql, params, method) => {
    const { CLOUDFLARE_ACCOUNT_ID: account, LABELVAULT_D1_DATABASE_ID: id, CLOUDFLARE_API_TOKEN: token } = env;
    if (!account || !id || !token) throw new Error("Missing D1 credentials");
    const url = `https://api.cloudflare.com/client/v4/accounts/${encodeURIComponent(account)}/d1/database/${encodeURIComponent(id)}/raw`;
    const response = await fetch(url, {
      method: "POST",
      headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
      body: JSON.stringify({ sql, params }),
      cache: "no-store",
      redirect: "error",
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`D1 request failed (HTTP ${response.status})`);
    const parsed = rawResponse.safeParse(await response.json());
    if (!parsed.success) throw new Error("D1 query failed");
    // D1 /raw preserves projection order, including for DELETE ... RETURNING.
    if (method === "run") return { rows: [] };
    const result = z.object({ rows: z.array(z.array(z.unknown())) }).safeParse(parsed.data.result[0].results);
    if (!result.success) throw new Error("Invalid D1 result");
    const { rows } = result.data;
    return { rows: method === "get" ? rows[0] : rows };
  }, { schema });
}
