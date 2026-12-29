import { randomBytes, createHash } from "node:crypto";
import { getPublicKeyFromAddress, verifySignature, signatureBytes, type Address } from "@solana/kit";
import type { Query } from "./database";

export class WorkspaceError extends Error {
  constructor(
    message: string,
    readonly status = 403,
  ) {
    super(message);
  }
}
export const lifetime = 8 * 3600;
const digest = (token: string) => createHash("sha256").update(token).digest("hex");

export function authentication(sql: Query, origin: string, wallet: Address) {
  const key = (token: string) => digest(origin + "|" + token);
  return {
    async challenge() {
      const id = randomBytes(24).toString("hex");
      const issued = new Date();
      const message = [
        new URL(origin).host + " wants you to sign in with your Solana account:",
        wallet,
        "",
        "Sign in to your LabelVault workspace. This message does not authorize any transaction.",
        "",
        "URI: " + origin,
        "Version: 1",
        "Chain ID: solana:devnet",
        "Nonce: " + id,
        "Issued At: " + issued.toISOString(),
        "Expiration Time: " + new Date(+issued + 300000).toISOString(),
      ].join("\n");
      await sql("delete from labelvault.challenges where expires <= now()");
      await sql("delete from labelvault.sessions where expires <= now()");
      const rows = await sql(
        `insert into labelvault.challenges(id,wallet,message,expires)
    select $1,$2,$3,now()+interval '5 minutes'
    where (select count(*) from labelvault.challenges where wallet=$2)<12
    and (select count(*) from labelvault.challenges)<5000 returning id`,
        [key(id), wallet, message],
      );
      if (!rows.length) throw new WorkspaceError("Too many sign-in attempts. Wait five minutes.", 429);
      return { id, message };
    },
    async verify(id: string, signature: string) {
      const [row] = await sql<{ message: string }>(
        "delete from labelvault.challenges where id=$1 and wallet=$2 and expires>now() returning message",
        [key(id), wallet],
      );
      const bytes = Uint8Array.from(Buffer.from(signature, "base64"));
      if (
        !row ||
        bytes.length !== 64 ||
        !(await verifySignature(
          await getPublicKeyFromAddress(wallet),
          signatureBytes(bytes),
          new TextEncoder().encode(row.message),
        ))
      )
        throw new WorkspaceError("Signature expired or invalid. Sign in again.", 401);
      const token = randomBytes(32).toString("hex");
      await sql(
        "insert into labelvault.profiles(wallet) values($1) on conflict(wallet) do update set last_login=now()",
        [wallet],
      );
      await sql(
        "insert into labelvault.sessions(digest,wallet,expires) values($1,$2,now()+interval '8 hours')",
        [key(token), wallet],
      );
      return token;
    },
    async valid(token: string) {
      return (
        !!token &&
        (
          await sql("select 1 from labelvault.sessions where digest=$1 and wallet=$2 and expires>now()", [
            key(token),
            wallet,
          ])
        ).length === 1
      );
    },
    async logout(token: string) {
      await sql("delete from labelvault.sessions where digest=$1 and wallet=$2", [key(token), wallet]);
    },
  };
}
