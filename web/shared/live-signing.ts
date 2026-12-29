import {
  assertIsFullySignedTransaction,
  createTransactionMessage,
  decompileTransactionMessage,
  getCompiledTransactionMessageDecoder,
  getPublicKeyFromAddress,
  setTransactionMessageComputeUnitLimit,
  setTransactionMessageComputeUnitPrice,
  verifySignature,
  type Instruction,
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

// Quote the compute budget before signing so wallets need not insert a priority fee.
// At this price the priority fee rounds up to one lamport.
const budget: readonly Instruction[] = setTransactionMessageComputeUnitPrice(
  1n,
  setTransactionMessageComputeUnitLimit(300_000, createTransactionMessage({ version: 0 })),
).instructions;
const budgetProgram = budget[0].programAddress;

export async function preview(rpc: Rpc, payer: Address, plan: Plan, version: 0 | 1) {
  const created = Date.now();
  const { value: lifetime } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const tx = campaignTransaction(
    payer,
    version === 0 ? [...budget, ...plan.instructions] : plan.instructions,
    version,
    lifetime,
  );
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

export type FeeChange = { fee: bigint; debit: bigint | null };
const changed =
  "Phantom changed the transaction beyond network fees. Nothing was sent. Review the campaign again.";

// Wallets can recompile a v0 message with a different static key order. Compare
// resolved account privileges and instruction contents, never just the program IDs.
function intent(bytes: Preview["tx"]["messageBytes"]) {
  const message = getCompiledTransactionMessageDecoder().decode(bytes);
  if (
    message.version !== 0 ||
    message.addressTableLookups?.length ||
    message.header.numSignerAccounts !== 1 ||
    message.header.numReadonlySignerAccounts !== 0 ||
    new Set(message.staticAccounts).size !== message.staticAccounts.length
  )
    throw Error(changed);
  const keys = message.staticAccounts;
  const writable = keys.length - message.header.numReadonlyNonSignerAccounts;
  const seen = new Set<number>();
  const actions: Instruction[] = [];
  for (const instruction of decompileTransactionMessage(message).instructions) {
    if (instruction.programAddress !== budgetProgram) {
      actions.push(instruction);
      continue;
    }
    const data = instruction.data;
    if (
      !data ||
      instruction.accounts?.length ||
      seen.has(data[0]) ||
      !((data[0] === 2 && data.length === 5) || (data[0] === 3 && data.length === 9))
    )
      throw Error(changed);
    seen.add(data[0]);
  }
  return JSON.stringify({
    payer: keys[0],
    blockhash: message.lifetimeToken,
    accounts: keys.map((key, i) => key + (i < writable ? ":w" : ":r")).sort(),
    actions: actions.map((ix) => [
      ix.programAddress,
      ix.accounts?.map((a) => [a.address, a.role]) ?? [],
      ix.data ? hex(ix.data) : "",
    ]),
  });
}

export async function signAndSend(
  rpc: Rpc,
  prepared: Preview,
  sign: (bytes: Uint8Array) => Promise<Uint8Array>,
  submitted: (signature: Signature) => void,
  beforeSend?: () => Promise<void>,
  approveFee?: (change: FeeChange) => boolean,
) {
  const { tx, payer, bytes, lifetime } = prepared;
  // Open Phantom from the click handler without waiting for a second RPC round trip.
  if (Date.now() - prepared.created > 50000)
    throw Error("The transaction preview expired. Preview the action again for a fresh blockhash.");
  const returned = await sign(bytes.slice());
  if (returned.length > 1232) throw Error(changed);
  const complete = getTransactionDecoder().decode(returned);
  const signatureBytes = complete.signatures[payer];
  if (!signatureBytes)
    throw Error("Phantom did not sign with the connected wallet. Reconnect and try again.");
  const modified = hex(complete.messageBytes) !== hex(tx.messageBytes);
  if (modified && intent(complete.messageBytes) !== intent(tx.messageBytes)) throw Error(changed);
  if (!(await verifySignature(await getPublicKeyFromAddress(payer), signatureBytes, complete.messageBytes)))
    throw Error("The signature does not match this wallet. Nothing was sent.");
  if (modified) {
    const { value: fee } = await rpc
      .getFeeForMessage(toBase64(complete.messageBytes) as TransactionMessageBytesBase64, {
        commitment: "confirmed",
      })
      .send();
    if (fee == null) throw Error("The blockhash expired. Preview again. Nothing was sent.");
    const debit = prepared.debit === null ? null : prepared.debit + fee - prepared.fee;
    if (fee > prepared.fee && !approveFee?.({ fee, debit }))
      throw Error("The higher Phantom fee was not approved. Nothing was sent.");
  }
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
