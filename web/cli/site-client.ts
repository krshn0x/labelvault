import assert from "node:assert/strict";
import { getBase64EncodedWireTransaction, getSignatureFromTransaction, getTransactionDecoder, signTransaction,
  type KeyPairSigner } from "@solana/kit";
import { fromBase64, toBase64, unhex, type Rpc } from "../shared/chain";
import { sleep } from "./fixture";

export class SiteError extends Error {
  constructor(public code: number, message: string) { super(message); }
}

export function siteClient(url: string, rpc: Rpc) {
  const origin = new URL(url).origin;
  let cookie: string | null = null;
  async function request<T>(payload?: object, query = "") {
    const headers = new Headers(cookie ? { Cookie: cookie } : {});
    if (payload) {
      headers.set("Origin", origin);
      headers.set("Content-Type", "application/json");
    }
    const response = await fetch(`${origin}/api/vault${query}`, {
      method: payload ? "POST" : "GET", headers, body: payload ? JSON.stringify(payload) : undefined,
    });
    const data = await response.json() as T & { error?: string };
    if (!response.ok) throw new SiteError(response.status, data.error ?? "Site request failed");
    const newCookie = response.headers.get("Set-Cookie");
    if (newCookie) cookie = newCookie.split(";")[0];
    assert.match(response.headers.get("Cache-Control") ?? "", /no-store/);
    return data;
  }
  async function signIn(signer: KeyPairSigner, checkReplay = false) {
    const { id, message } = await request<{ id: string; message: string }>({ op: "challenge", wallet: signer.address });
    const signature = toBase64(new Uint8Array(await crypto.subtle.sign("Ed25519", signer.keyPair.privateKey, new TextEncoder().encode(message))));
    const verify = { op: "signIn", id, signature };
    assert.equal((await request<{ wallet: string }>(verify)).wallet, signer.address);
    assert(cookie);
    if (checkReplay) await assert.rejects(request(verify), error => error instanceof SiteError && error.code === 401);
  }
  async function stage(payload: object) {
    const { id, fingerprint } = await request<{ id: string; fingerprint: string }>({ op: "stage", payload });
    return { id, fingerprint: unhex(fingerprint) };
  }
  async function publish(id: string, wait = true) {
    for (let attempt = 0; attempt < 24; attempt++) {
      try { return await request<{ published: true }>({ op: "publish", id }); }
      catch (error) {
        if (!wait || !(error instanceof SiteError) || error.code !== 409 || attempt === 23) throw error;
        await sleep(2_000);
      }
    }
    throw new Error("Draft did not publish");
  }
  async function sign(signer: KeyPairSigner, action: object) {
    const { transaction: wire } = await request<{ transaction: string }>({ op: "build", action, version: 0 });
    const transaction = getTransactionDecoder().decode(fromBase64(wire));
    const signed = await signTransaction([signer.keyPair], transaction);
    const signature = getSignatureFromTransaction(signed);
    assert.equal(await rpc.sendTransaction(getBase64EncodedWireTransaction(signed), {
      encoding: "base64", preflightCommitment: "confirmed", maxRetries: 3n,
    }).send(), signature);
    for (let i = 0; i < 80; i++) {
      const { value: [status] } = await rpc.getSignatureStatuses([signature]).send();
      assert(!status?.err, JSON.stringify(status?.err));
      if (status?.confirmationStatus === "finalized") return signature;
      await sleep(600);
    }
    throw new Error(`Transaction did not finalize: ${signature}`);
  }
  return { request, signIn, stage, publish, sign };
}
