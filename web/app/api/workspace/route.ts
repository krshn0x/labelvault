import { NextRequest, NextResponse } from "next/server";
import { address } from "@solana/kit";
import { z } from "zod";
import { database, databaseUrl } from "@/server/database";
import { authentication, lifetime, WorkspaceError } from "@/server/auth";
import { workspace } from "@/server/workspace";
import { walletAddress, actions } from "@/shared/workspace";
import { DEVNET_RPC, rpcFor } from "@/shared/chain";
import { verifyDevnetRpc } from "@/shared/network";

const rpc = rpcFor(process.env.LABELVAULT_DEVNET_RPC || DEVNET_RPC);
const reply = (body: unknown, status = 200) =>
  NextResponse.json(body, { status, headers: { "Cache-Control": "private, no-store" } });
const login = z.object({ id: z.string().regex(/^[0-9a-f]{48}$/), signature: z.string().length(88) });
const base = z.object({ wallet: walletAddress, action: z.string() });
const cookie = "lv_session";
async function read(req: NextRequest) {
  const reader = req.body?.getReader();
  if (!reader) throw new WorkspaceError("Missing request.", 400);
  const parts: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.length;
    if (size > 2600000) {
      await reader.cancel();
      throw new WorkspaceError("Dataset too large.", 413);
    }
    parts.push(value);
  }
  try {
    return JSON.parse(Buffer.concat(parts).toString("utf8")) as unknown;
  } catch {
    throw new WorkspaceError("Invalid request.", 400);
  }
}
export async function POST(req: NextRequest) {
  try {
    const origin = req.headers.get("origin");
    if (
      !origin ||
      origin !== req.nextUrl.protocol + "//" + req.headers.get("host") ||
      req.headers.get("content-type")?.split(";")[0] !== "application/json"
    )
      return reply({ error: "Invalid origin." }, 403);
    const input = await read(req);
    const { wallet, action } = base.parse(input);
    if (!databaseUrl())
      return reply(
        { configured: false, authenticated: false, error: "Cloud storage is offline." },
        action === "status" ? 200 : 503,
      );
    const sql = database();
    const actor = address(wallet),
      auth = authentication(sql, origin, actor);
    const token = req.cookies.get(cookie)?.value ?? "";
    const session = (value: string) => {
      const response = reply({ authenticated: !!value });
      response.cookies.set(cookie, value, {
        maxAge: value ? lifetime : 0,
        httpOnly: true,
        secure: origin.startsWith("https:"),
        sameSite: "strict",
        path: "/api/workspace",
      });
      return response;
    };
    if (action === "challenge") return reply(await auth.challenge());
    if (action === "verify") {
      const proof = login.parse(input);
      const next = await auth.verify(proof.id, proof.signature);
      if (token) await auth.logout(token);
      return session(next);
    }
    if (action === "logout") {
      if (token) await auth.logout(token);
      return session("");
    }
    const authenticated = await auth.valid(token);
    if (action === "status") return reply({ configured: true, authenticated });
    if (!authenticated) return reply({ error: "Sign in again to access this wallet’s workspace." }, 401);
    const operation = actions.parse(input);
    await verifyDevnetRpc(rpc);
    return reply(await workspace(sql, rpc, actor)(operation));
  } catch (e) {
    if (e instanceof WorkspaceError) return reply({ error: e.message }, e.status);
    if (e instanceof z.ZodError)
      return reply({ error: "Check your wallet address and campaign details." }, 400);
    console.error("Workspace request failed", e instanceof Error ? e.name : "unknown");
    return reply({ error: "Could not verify workspace data. Refresh and try again." }, 503);
  }
}
