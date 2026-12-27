import { address, createNoopSigner, type Address, type Instruction } from "@solana/kit";
import {
  AccountState,
  fetchAllMaybeMint,
  fetchMint,
  fetchToken,
  getTokenDecoder,
  getTokenSize,
  getMintSize,
  TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { APPROVAL_WINDOW, ata, configPda, programDataPda, fromBase64, type Rpc } from "./chain";
import * as ix from "./generated";
import { campaignFunding } from "./funding";

export const authority = address("DsDDDEA5Q9mnJSj2HB51Pc1UCEDrmGGbCc2CdaQYJmmJ");
export const shares = { trainerBps: 4000, reviewerBps: 3000, treasuryBps: 1500, buybackBps: 1500 };

export type Plan = {
  title: string;
  description: string[];
  instructions: Instruction[];
};

export const sol = (value: bigint) => (Number(value) / 1e9).toFixed(9).replace(/\.?0+$/, "") + " SOL";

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

export type Asset = { mint: Address; source: Address; decimals: number; balance: bigint };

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

export async function fundingAssets(rpc: Rpc, actor: Address): Promise<Asset[]> {
  const { value } = await rpc
    .getTokenAccountsByOwner(
      actor,
      { programId: TOKEN_PROGRAM_ADDRESS },
      { encoding: "base64", commitment: "confirmed" },
    )
    .send();
  const candidates = value.flatMap(({ pubkey, account }) => {
    const bytes = fromBase64(account.data[0]);
    if (account.owner !== TOKEN_PROGRAM_ADDRESS || bytes.length !== getTokenSize()) return [];
    const t = getTokenDecoder().decode(bytes);
    return t.owner === actor && t.state === AccountState.Initialized && t.amount > 0n
      ? [{ mint: t.mint, source: pubkey, balance: t.amount }]
      : [];
  });
  const results: Asset[] = [];
  for (let i = 0; i < candidates.length; i += 100) {
    const batch = candidates.slice(i, i + 100);
    const mints = await fetchAllMaybeMint(
      rpc,
      batch.map((c) => c.mint),
      { commitment: "confirmed" },
    );
    mints.forEach((m, j) => {
      if (!m.exists || m.data.freezeAuthority.__option !== "None" || !m.data.isInitialized) return;
      results.push({ ...batch[j], decimals: checkMint(m) });
    });
  }
  return results;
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
  if (part.length > decimals) throw Error("This token accepts up to " + decimals + " decimal places.");
  const reward = BigInt(whole + part.padEnd(decimals, "0"));
  if (reward <= 0n) throw Error("The reward must be positive.");
  const quote = campaignFunding(reward, count, shares);
  if (!quote.reviewFee)
    throw Error("Increase the reward so each reviewer can earn at least one token base unit.");
  return quote;
}
export async function fundCampaign(
  rpc: Rpc,
  ownerAddress: Address,
  campaign: Address,
  id: bigint,
  count: number,
  asset: Asset,
  input: string,
): Promise<Plan> {
  const { source, mint } = asset;
  const [decimals, token] = await Promise.all([
    mintDecimals(rpc, mint),
    fetchToken(rpc, source, { commitment: "confirmed" }),
  ]);
  if (
    token.programAddress !== TOKEN_PROGRAM_ADDRESS ||
    token.space !== BigInt(getTokenSize()) ||
    token.data.owner !== ownerAddress ||
    token.data.mint !== mint ||
    token.data.state !== AccountState.Initialized ||
    asset.decimals !== decimals
  )
    throw Error("The selected token account changed. Refresh balances and choose it again.");
  const q = fundingQuote(input, decimals, count);
  if (q.totalDeposit > token.data.amount)
    throw Error("Insufficient token balance. Reduce the reward or task count.");
  const escrow = await ata(campaign, mint);
  const display = (v: bigint) => units(v, decimals);
  return {
    title: "Fund campaign",
    description: [
      "Deposit " +
        display(q.totalDeposit) +
        " tokens for " +
        count +
        " tasks. Remaining balance " +
        display(token.data.amount - q.totalDeposit) +
        ".",
      "Mint " + mint,
      "Source " + source,
      "Escrow " + escrow,
      "Campaign " + campaign,
      "Per task · labeller " +
        display(q.trainerReward) +
        " · each approving reviewer " +
        display(q.reviewFee) +
        " · treasury " +
        display(q.treasuryShare) +
        " · buyback " +
        display(q.buybackShare),
    ],
    instructions: [
      ix.getCreateCampaignInstruction({
        owner: createNoopSigner(ownerAddress),
        config: await configPda(),
        mint,
        campaign,
        escrow,
        ownerToken: source,
        campaignId: id,
        trainerReward: q.trainerReward,
        taskCount: count,
      }),
    ],
  };
}
