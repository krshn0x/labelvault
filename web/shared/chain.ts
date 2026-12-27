import {
  getProgramDerivedAddress, getAddressEncoder, address, appendTransactionMessageInstructions, createSolanaRpc, createTransactionMessage,
  getBase64EncodedWireTransaction, pipe, setTransactionMessageFeePayer, setTransactionMessageLifetimeUsingBlockhash,
  compileTransaction, type Address, type Blockhash, type Instruction, type ReadonlyUint8Array, type TransactionSigner,
} from "@solana/kit";
import {
  findAssociatedTokenPda, getCreateAssociatedTokenIdempotentInstruction, TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import {
  LABELVAULT_PROGRAM_ADDRESS, getCampaignDecoder, getCampaignSize, getConfigDecoder, getConfigSize,
  getTrainerAccessDecoder, getTrainerAccessSize, TRAINER_ACCESS_DISCRIMINATOR,
  getReviewDecoder, getReviewSize, getReviewerProfileDecoder, getReviewerProfileSize,
  getSubmissionDecoder, getSubmissionSize, findCampaignPda, findConfigPda, findReviewPda, findReviewerProfilePda, findSubmissionPda,
} from "./generated";
import { CAMPAIGN_DISCRIMINATOR, CONFIG_DISCRIMINATOR, REVIEW_DISCRIMINATOR,
  REVIEWER_PROFILE_DISCRIMINATOR, SUBMISSION_DISCRIMINATOR } from "./generated";

export const APPROVAL_WINDOW = 259_200n;
export const DEVNET_RPC = "https://api.devnet.solana.com";
export const DEVNET_CHAIN = "solana:devnet";
export const encoder = new TextEncoder();
export const rpcFor = (url: string) => createSolanaRpc(url);
export type Rpc = ReturnType<typeof rpcFor>;

export const configPda = async () => (await findConfigPda())[0];
export const programDataPda = async () => (await getProgramDerivedAddress({
  programAddress: address("BPFLoaderUpgradeab1e11111111111111111111111"),
  seeds: [getAddressEncoder().encode(LABELVAULT_PROGRAM_ADDRESS)],
}))[0];
export const trainerAccessPda = async (campaign: Address, trainer: Address) => (await getProgramDerivedAddress({
  programAddress: LABELVAULT_PROGRAM_ADDRESS,
  seeds: [encoder.encode("trainer"), getAddressEncoder().encode(campaign), getAddressEncoder().encode(trainer)],
}))[0];
export const reviewerPda = async (reviewer: Address) => (await findReviewerProfilePda({ reviewer }))[0];
export const campaignPda = async (owner: Address, campaignId: bigint) => (await findCampaignPda({ owner, campaignId }))[0];
export const submissionPda = async (campaign: Address, taskIndex: number) =>
  (await findSubmissionPda({ campaign, taskIndex }))[0];
export const reviewPda = async (submission: Address, reviewer: Address) =>
  (await findReviewPda({ submission, reviewer }))[0];
export const ata = async (owner: Address, mint: Address) =>
  (await findAssociatedTokenPda({ owner, mint, tokenProgram: TOKEN_PROGRAM_ADDRESS }))[0];

export async function ensureAta(payer: TransactionSigner, owner: Address, mint: Address) {
  const account = await ata(owner, mint);
  return getCreateAssociatedTokenIdempotentInstruction({ payer, ata: account, owner, mint });
}

export const hex = (bytes: ReadonlyUint8Array) =>
  Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
export const unhex = (value: string) => {
  if (!/^[0-9a-f]{64}$/.test(value)) throw new Error("Invalid fingerprint");
  return Uint8Array.from(value.match(/../g)!, (byte) => parseInt(byte, 16));
};
export const fromBase64 = (value: string) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
export const toBase64 = (value: ReadonlyUint8Array) => btoa(String.fromCharCode(...value));
export const hashText = async (value: string) =>
  hex(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(value))));

function decodeAccount<T>(value: { owner: string; data: readonly [string, string] } | null,
  size: number, discriminator: ReadonlyUint8Array, decoder: { decode(bytes: Uint8Array): T }
): T | null {
  if (!value) return null;
  const raw = fromBase64(value.data[0]);
  if (value.owner !== LABELVAULT_PROGRAM_ADDRESS || raw.length !== size ||
      hex(raw.subarray(0, 8)) !== hex(discriminator)) {
    throw new Error("Invalid LabelVault account data");
  }
  return decoder.decode(raw);
}

export function chain(rpc: Rpc, commitment: "finalized" | "confirmed" = "finalized") {
 const options = { commitment, encoding: "base64" } as const;
 const account = async (key: Address) => (await rpc.getAccountInfo(key, options).send()).value;
 return {
  async config() {
    return decodeAccount(await account(await configPda()), getConfigSize(), CONFIG_DISCRIMINATOR, getConfigDecoder());
  },
  async reviewer(wallet: Address) {
    const profile = decodeAccount(await account(await reviewerPda(wallet)),
      getReviewerProfileSize(), REVIEWER_PROFILE_DISCRIMINATOR, getReviewerProfileDecoder());
    return profile?.reviewer === wallet;
  },
  async trainerAccess(campaign: Address, trainer: Address) {
    const data = decodeAccount(await account(await trainerAccessPda(campaign, trainer)),
      getTrainerAccessSize(), TRAINER_ACCESS_DISCRIMINATOR, getTrainerAccessDecoder());
    return data?.campaign === campaign && data?.trainer === trainer;
  },
  async campaign(key: Address) {
    const data = decodeAccount(await account(key), getCampaignSize(), CAMPAIGN_DISCRIMINATOR, getCampaignDecoder());
    if (data && await campaignPda(data.owner, data.campaignId) !== key) throw new Error("Invalid campaign PDA");
    return data;
  },
  async submissions(keys: Address[], campaign: Address) {
    const result = [];
    for (let index = 0; index < keys.length; index += 100) {
      const group = keys.slice(index, index + 100);
      const { value } = await rpc.getMultipleAccounts(group, options).send();
      result.push(...await Promise.all(value.map(async (item, i) => {
        const data = decodeAccount(item, getSubmissionSize(), SUBMISSION_DISCRIMINATOR, getSubmissionDecoder());
        if (data && (data.campaign !== campaign || await submissionPda(campaign, data.taskIndex) !== group[i])) {
          throw new Error("Invalid submission PDA");
        }
        return data;
      })));
    }
    return result;
  },
  async review(submission: Address, reviewer: Address) {
    const data = decodeAccount(await account(await reviewPda(submission, reviewer)),
      getReviewSize(), REVIEW_DISCRIMINATOR, getReviewDecoder());
    if (data && (data.submission !== submission || data.reviewer !== reviewer)) throw new Error("Invalid review PDA");
    return data;
  },
  async hasReview(submissions: Address[], reviewer: Address) {
    for(let offset=0;offset<submissions.length;offset+=100) {
      const group=submissions.slice(offset,offset+100);
      const keys=await Promise.all(group.map(s=>reviewPda(s,reviewer)));
      const {value}=await rpc.getMultipleAccounts(keys, options).send();
      for(const [i,item] of value.entries()){
        const data=decodeAccount(item,getReviewSize(),REVIEW_DISCRIMINATOR,getReviewDecoder());
        if(!data)continue;
        if(data.submission!==group[i]||data.reviewer!==reviewer)throw Error("Invalid review PDA");
        return true;
      }
    }
    return false;
  },
  async firstUnreviewed(submissions: Address[], reviewer: Address) {
    for (let offset = 0; offset < submissions.length; offset += 100) {
      const group = submissions.slice(offset, offset + 100);
      const keys = await Promise.all(group.map(submission => reviewPda(submission, reviewer)));
      const { value } = await rpc.getMultipleAccounts(keys, options).send();
      for (const [index, item] of value.entries()) {
        const data = decodeAccount(item, getReviewSize(), REVIEW_DISCRIMINATOR, getReviewDecoder());
        if (!data) return offset + index;
        if (data.submission !== group[index] || data.reviewer !== reviewer) throw new Error("Invalid review PDA");
      }
    }
    return -1;
  },
 };
}

export function campaignTransaction(payer: Address, instructions: Instruction[], version: 0 | 1,
  blockhash: { blockhash: Blockhash; lastValidBlockHeight: bigint }) {
  return pipe(
    createTransactionMessage({ version }),
    (message) => setTransactionMessageFeePayer(payer, message),
    (message) => setTransactionMessageLifetimeUsingBlockhash(blockhash, message),
    (message) => appendTransactionMessageInstructions(instructions, message),
    compileTransaction,
  );
}

export async function unsignedTransaction(rpc: Rpc, payer: Address, instructions: Instruction[], version: 0 | 1) {
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const wire = getBase64EncodedWireTransaction(campaignTransaction(payer, instructions, version, blockhash));
  const { value } = await rpc.simulateTransaction(wire, {
    encoding: "base64", sigVerify: false, commitment: "confirmed",
  }).send();
  if (value.err) {
    const reason = value.logs?.find((log) => log.includes("Error Message:"));
    throw new Error(reason?.split("Error Message: ")[1] ?? "The chain rejected this transaction in simulation");
  }
  return wire;
}

export const asAddress = (value: string) => address(value);
