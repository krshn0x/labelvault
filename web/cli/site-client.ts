import assert from "node:assert/strict";
import { getBase64EncodedWireTransaction, getSignatureFromTransaction, getTransactionDecoder, getCompiledTransactionMessageDecoder, blockhash, signTransaction,
  type KeyPairSigner, type Address, type Instruction } from "@solana/kit";
import { campaignTransaction, fromBase64, toBase64, unhex, type Rpc } from "../shared/chain";
import { sleep } from "./fixture";

export class SiteError extends Error {
  constructor(public code: number, message: string, public issues?: { line: number; message: string }[]) { super(message); }
}

/** Fails before any transaction if the deployed API is not pinned to this program and mint. */
export async function assertSitePinned(site: string, rpc: Rpc, expected: { program: string; mint: string }) {
  const advertised = await siteClient(site, rpc).identity();
  assert.equal(advertised.program, expected.program, `${site} serves a different LabelVault program`);
  assert.equal(advertised.mint, expected.mint,
    `${site} advertises mint ${advertised.mint ?? "(unset)"}; set its LABELVAULT_MINT variable to ${expected.mint}`);
}

export function verifiedTransaction(wire: string, payer: Address, instructions: Instruction[]) {
  const received = getTransactionDecoder().decode(fromBase64(wire));
  const message = getCompiledTransactionMessageDecoder().decode(received.messageBytes);
  // The block height is client metadata. Only the recent blockhash is in the signed message.
  const expected = campaignTransaction(payer, instructions, 0, {
    blockhash: blockhash(message.lifetimeToken), lastValidBlockHeight: 0n,
  });
  assert.deepEqual(received.messageBytes, expected.messageBytes, "Worker transaction differs from the requested action");
  return expected;
}

export function siteClient(url: string, rpc: Rpc) {
  const origin = new URL(url).origin;
  let cookie: string | null = null;
  async function exchange(payload?: object, query = "") {
    const headers = new Headers(cookie ? { Cookie: cookie } : {});
    if (payload) {
      headers.set("Origin", origin);
      headers.set("Content-Type", "application/json");
    }
    const response = await fetch(`${origin}/api/vault${query}`, {
      method: payload ? "POST" : "GET", headers, body: payload ? JSON.stringify(payload) : undefined,
    });
    if (!response.ok) {
      const data = await response.json() as { error?: string; issues?: SiteError["issues"] };
      throw new SiteError(response.status, data.error ?? "Site request failed", data.issues);
    }
    const newCookie = response.headers.get("Set-Cookie");
    if (newCookie) cookie = newCookie.split(";")[0];
    assert.match(response.headers.get("Cache-Control") ?? "", /no-store/);
    return response;
  }
  async function request<T>(payload?: object, query = ""): Promise<T> {
    return await (await exchange(payload, query)).json() as T;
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
  async function exportLabels(query: string) {
    const response = await exchange(undefined, query);
    assert.match(response.headers.get("Content-Type") ?? "", /application\/x-ndjson/);
    assert.match(response.headers.get("Content-Disposition") ?? "", /attachment/);
    const body = (await response.text()).trim();
    return {
      settled: Number(response.headers.get("X-LabelVault-Settled-Count")),
      exported: Number(response.headers.get("X-LabelVault-Exported-Count")),
      rows: body ? body.split("\n").map(line => JSON.parse(line) as unknown) : [],
    };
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
  async function sign(signer: KeyPairSigner, action: object, expected: Instruction[]) {
    const { transaction: wire } = await request<{ transaction: string }>({ op: "build", action, version: 0 });
    const transaction = verifiedTransaction(wire, signer.address, expected);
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
  /** The anonymous identity the deployed API advertises: its program and the default campaign mint. */
  async function identity() {
    return request<{ program: string; mint: string | null; wallet: null }>();
  }
  return { request, signIn, stage, publish, sign, exportLabels, identity };
}
