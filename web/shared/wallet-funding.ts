import { address, createNoopSigner, type Address, type Instruction, type KeyPairSigner } from "@solana/kit";
import { getCreateAccountInstruction } from "@solana-program/system";
import {
  getInitializeMint2Instruction,
  getMintSize,
  getMintToInstruction,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { ata, configPda, ensureAta, programDataPda, type Rpc } from "./chain";
import * as ix from "./generated";
import type { campaignFunding } from "./funding";

export const authority = address("DsDDDEA5Q9mnJSj2HB51Pc1UCEDrmGGbCc2CdaQYJmmJ");
export const shares = { trainerBps: 4000, reviewerBps: 3000, treasuryBps: 1500, buybackBps: 1500 };
export const unit = 1_000_000n;
export type Plan = {
  title: string;
  description: string[];
  instructions: Instruction[];
  actors: KeyPairSigner[];
};

export const rent = (rpc: Rpc, size: number) =>
  rpc.getMinimumBalanceForRentExemption(BigInt(size), { commitment: "confirmed" }).send();
export const units = (value: bigint) => (Number(value) / 1e6).toString() + " TEST";
export const sol = (value: bigint) => (Number(value) / 1e9).toFixed(9).replace(/\.?0+$/, "") + " SOL";

export async function initialize(owner: Address, seconds: bigint): Promise<Plan> {
  if (![30n, 259200n].includes(seconds)) throw Error("Choose a supported approval window.");
  return {
    title: "Initialize Devnet protocol",
    actors: [],
    description: [
      `One-time program-wide setup. The ${seconds === 30n ? "30-second" : "72-hour"} owner window cannot be edited by this program.`,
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
        approvalWindowSecs: seconds,
        treasuryWallet: owner,
        buybackWallet: owner,
      }),
    ],
  };
}

export async function fundCampaign(
  rpc: Rpc,
  r: {
    owner: Address;
    mint: KeyPairSigner;
    campaign: Address;
    escrow: Address;
    quote: ReturnType<typeof campaignFunding>;
    id: bigint;
    reward: bigint;
  },
): Promise<Plan> {
  const { owner: payer, campaign, escrow, quote } = r;
  const owner = createNoopSigner(payer),
    mint = r.mint.address,
    config = await configPda();
  const ownerToken = await ata(payer, mint);
  const size = getMintSize();
  return {
    title: "Mint TEST and fund escrow",
    actors: [r.mint],
    description: [
      `Create a new six-decimal Devnet mint ${mint}. Your wallet retains mint authority.`,
      `Issue ${units(quote.totalDeposit)} to your token account and deposit all of it into escrow ${escrow}.`,
    ],
    instructions: [
      getCreateAccountInstruction({
        payer: owner,
        newAccount: r.mint,
        lamports: await rent(rpc, size),
        space: BigInt(size),
        programAddress: TOKEN_PROGRAM_ADDRESS,
      }),
      getInitializeMint2Instruction({ mint, decimals: 6, mintAuthority: payer, freezeAuthority: null }),
      await ensureAta(owner, payer, mint),
      getMintToInstruction({ mint, token: ownerToken, mintAuthority: owner, amount: quote.totalDeposit }),
      ix.getCreateCampaignInstruction({
        owner,
        config,
        mint,
        campaign,
        escrow,
        ownerToken,
        campaignId: r.id,
        trainerReward: r.reward,
        taskCount: quote.taskCount,
      }),
    ],
  };
}
