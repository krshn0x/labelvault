import { getCreateAccountWithSeedInstruction } from "@solana-program/system";
import {
  address,
  createAddressWithSeed,
  createNoopSigner,
  type Address,
  type Instruction,
} from "@solana/kit";
import {
  getCloseAccountInstruction,
  getInitializeAccount3Instruction,
  fetchMint,
  getTokenSize,
  getMintSize,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { APPROVAL_WINDOW, ata, configPda, programDataPda, type Rpc } from "./chain";
import * as ix from "./generated";
import { campaignFunding } from "./funding";

export const authority = address("DsDDDEA5Q9mnJSj2HB51Pc1UCEDrmGGbCc2CdaQYJmmJ");
export const shares = { trainerBps: 4000, reviewerBps: 3000, treasuryBps: 1500, buybackBps: 1500 };

export type Plan = {
  title: string;
  description: string[];
  instructions: Instruction[];
};

export const WRAPPED_SOL = address("So11111111111111111111111111111111111111112");
export const sol = (value: bigint) =>
  (value < 0n ? "-" : "") + units(value < 0n ? -value : value, 9) + " SOL";

export async function initialize(owner: Address): Promise<Plan> {
  return {
    title: "Initialize Devnet protocol",

    description: [
      `One-time program-wide setup. The 72-hour owner window cannot be edited by this program.`,
      "Trainer 40% · reviewer reserve 30% · treasury 15% · buyback 15%",
      "Admin, treasury and buyback each use " + owner,
      "Config account " + (await configPda()),
    ],
    instructions: [
      ix.getInitializeConfigInstruction({
        admin: createNoopSigner(owner),
        config: await configPda(),
        programData: await programDataPda(),
        ...shares,
        approvalWindowSecs: APPROVAL_WINDOW,
        treasuryWallet: owner,
        buybackWallet: owner,
      }),
    ],
  };
}

function checkMint(mint: Awaited<ReturnType<typeof fetchMint>>) {
  if (
    mint.programAddress !== TOKEN_PROGRAM_ADDRESS ||
    mint.space !== BigInt(getMintSize()) ||
    !mint.data.isInitialized ||
    mint.data.freezeAuthority.__option !== "None"
  )
    throw Error("Choose an initialized classic SPL mint without a freeze authority.");
  return mint.data.decimals;
}

export async function mintDecimals(rpc: Rpc, mint: Address) {
  return checkMint(await fetchMint(rpc, mint, { commitment: "confirmed" }));
}
export function units(value: bigint, decimals: number) {
  const raw = value.toString().padStart(decimals + 1, "0");
  if (!decimals) return raw;
  const fraction = raw.slice(-decimals).replace(/0+$/, "");
  return raw.slice(0, -decimals) + (fraction ? "." + fraction : "");
}
export function fundingQuote(input: string, decimals: number, count: number) {
  if (!/^\d{1,20}(?:\.\d+)?$/.test(input) || input.length > 280)
    throw Error("Enter a positive reward per task.");
  const [whole, part = ""] = input.split(".");
  if (part.length > decimals) throw Error("SOL accepts up to " + decimals + " decimal places.");
  const reward = BigInt(whole + part.padEnd(decimals, "0"));
  if (reward <= 0n) throw Error("The reward must be positive.");
  const quote = campaignFunding(reward, count, shares);
  if (!quote.reviewFee) throw Error("Increase the reward so each reviewer can earn at least one lamport.");
  return quote;
}
export async function fundingBalance(rpc: Rpc, owner: Address) {
  const [wallet, campaignRent, temporaryRent] = await Promise.all([
    rpc.getBalance(owner, { commitment: "confirmed" }).send(),
    rpc.getMinimumBalanceForRentExemption(BigInt(ix.getCampaignSize())).send(),
    rpc.getMinimumBalanceForRentExemption(BigInt(getTokenSize())).send(),
  ]);
  return { balance: wallet.value, rent: campaignRent + temporaryRent, temporaryRent };
}

// The System Program requires a fresh address. Never reuse, drain or close a wallet's existing WSOL account.
export async function temporarySol(owner: Address, rent: bigint, deposit = 0n) {
  const signer = createNoopSigner(owner);
  const seed = crypto.randomUUID().replaceAll("-", "");
  const account = await createAddressWithSeed({
    baseAddress: owner,
    seed,
    programAddress: TOKEN_PROGRAM_ADDRESS,
  });
  return {
    account,
    prepare: [
      getCreateAccountWithSeedInstruction({
        payer: signer,
        newAccount: account,
        base: owner,
        seed,
        amount: rent + deposit,
        space: BigInt(getTokenSize()),
        programAddress: TOKEN_PROGRAM_ADDRESS,
      }),
      getInitializeAccount3Instruction({ account, mint: WRAPPED_SOL, owner }),
    ],
    close: getCloseAccountInstruction({ account, destination: owner, owner: signer }),
  };
}

export async function fundCampaign(
  rpc: Rpc,
  ownerAddress: Address,
  campaign: Address,
  id: bigint,
  count: number,
  input: string,
): Promise<Plan> {
  const q = fundingQuote(input, 9, count);
  const { balance, rent, temporaryRent } = await fundingBalance(rpc, ownerAddress);
  if (balance <= q.totalDeposit + rent + temporaryRent)
    throw Error("Insufficient Devnet SOL for escrow, rent and the network fee.");
  const temp = await temporarySol(ownerAddress, temporaryRent, q.totalDeposit);
  const escrow = await ata(campaign, WRAPPED_SOL);
  return {
    title: "Fund campaign",
    description: [
      "Deposit " + sol(q.totalDeposit) + " for " + count + " tasks on Devnet.",
      "Only the deposit is wrapped for escrow. Account rent is " +
        sol(rent) +
        ". Another " +
        sol(temporaryRent) +
        " is needed temporarily and returned in this transaction.",
      "Escrow " + escrow,
      "Campaign " + campaign,
      "Per task · labeller " +
        sol(q.trainerReward) +
        " · each approving reviewer " +
        sol(q.reviewFee) +
        " · treasury " +
        sol(q.treasuryShare) +
        " · buyback " +
        sol(q.buybackShare),
      "Settlement pays the labeller, treasury and buyback in wrapped SOL. Reviewer claims and owner refunds return SOL.",
    ],
    instructions: [
      ...temp.prepare,
      ix.getCreateCampaignInstruction({
        owner: createNoopSigner(ownerAddress),
        config: await configPda(),
        mint: WRAPPED_SOL,
        campaign,
        escrow,
        ownerToken: temp.account,
        campaignId: id,
        trainerReward: q.trainerReward,
        taskCount: count,
      }),
      temp.close,
    ],
  };
}
