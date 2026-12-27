import {
  assertIsFullySignedTransaction,
  getBase64EncodedWireTransaction,
  getSignatureFromTransaction,
  getTransactionDecoder,
  getTransactionEncoder,
  type Address,
  type Signature,
  type TransactionMessageBytesBase64,
} from "@solana/kit";
import { campaignTransaction, hex, toBase64, type Rpc } from "./chain";
import type { Plan } from "./wallet-funding";

export async function preview(rpc: Rpc, payer: Address, plan: Plan, version: 0 | 1) {
  const created = Date.now();
  const { value: lifetime } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const tx = campaignTransaction(payer, plan.instructions, version, lifetime);
  const bytes = new Uint8Array(getTransactionEncoder().encode(tx));
  if (bytes.length > 1232) throw Error("Transaction exceeds Solana's size limit. Choose a smaller dataset.");
  const { value } = await rpc
    .simulateTransaction(getBase64EncodedWireTransaction(tx), {
      encoding: "base64",
      sigVerify: false,
      commitment: "confirmed",
    })
    .send();
  if (value.err) {
    const reason = value.logs?.find((line) => line.includes("Error Message:"))?.split("Error Message: ")[1];
    throw Error("Simulation failed. " + (reason ?? JSON.stringify(value.err)));
  }
  const fee =
    value.fee ??
    (
      await rpc
        .getFeeForMessage(toBase64(tx.messageBytes) as TransactionMessageBytesBase64, {
          commitment: "confirmed",
        })
        .send()
    ).value;
  if (fee == null) throw Error("Blockhash expired. Simulate again.");
  const debit =
    value.preBalances?.length && value.postBalances?.length
      ? value.preBalances[0] - value.postBalances[0]
      : null;
  return { plan, payer, tx, bytes, fee, debit, lifetime, created, units: value.unitsConsumed };
}
export type Preview = Awaited<ReturnType<typeof preview>>;

export async function signAndSend(
  rpc: Rpc,
  prepared: Preview,
  sign: (bytes: Uint8Array) => Promise<Uint8Array>,
  submitted: (signature: Signature) => void,
  beforeSend?: () => Promise<void>,
) {
  const { tx, payer, bytes, lifetime } = prepared;
  // Open Phantom from the click handler without waiting for a second RPC round trip.
  if (Date.now() - prepared.created > 50000)
    throw Error("The transaction preview expired. Preview the action again for a fresh blockhash.");
  const signed = getTransactionDecoder().decode(await sign(bytes.slice()));
  if (hex(signed.messageBytes) !== hex(tx.messageBytes) || !signed.signatures[payer])
    throw Error("The wallet changed the transaction or did not sign it. Nothing was sent.");
  const complete = { ...tx, signatures: { ...tx.signatures, [payer]: signed.signatures[payer] } };
  await beforeSend?.();
  if ((await rpc.getBlockHeight({ commitment: "confirmed" }).send()) >= lifetime.lastValidBlockHeight - 5n)
    throw Error(
      "The transaction expired while awaiting approval. Nothing was sent. Preview the action again.",
    );
  assertIsFullySignedTransaction(complete);
  const wire = getBase64EncodedWireTransaction(complete);
  const signature = getSignatureFromTransaction(complete);
  submitted(signature);
  const result = await rpc
    .sendTransaction(wire, {
      encoding: "base64",
      preflightCommitment: "confirmed",
      skipPreflight: false,
      maxRetries: 3n,
    })
    .send();
  if (result !== signature) throw Error("Unexpected receipt. Check the signature before retrying.");
  return signature;
}

export async function confirm(rpc: Rpc, signature: Signature) {
  for (let i = 0; i < 45; i++) {
    const {
      value: [status],
    } = await rpc.getSignatureStatuses([signature], { searchTransactionHistory: true }).send();
    if (status?.err) throw Error("Transaction failed. " + JSON.stringify(status.err));
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") return;
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw Error("Confirmation pending. Check Explorer and refresh the campaign before trying again.");
}
