import { type Address, type Base58EncodedBytes } from "@solana/kit";
import { campaignPda, trainerAccessPda, fromBase64, hex, type Rpc } from "./chain";
import {
  LABELVAULT_PROGRAM_ADDRESS,
  getCampaignSize,
  getCampaignDecoder,
  CAMPAIGN_DISCRIMINATOR,
  getTrainerAccessSize,
  getTrainerAccessDecoder,
  TRAINER_ACCESS_DISCRIMINATOR,
  CampaignStatus,
} from "./generated";

export type CampaignRow = {
  campaign: Address;
  role: "owner" | "trainer" | "reviewer";
  count: number;
  submitted: number;
  open: boolean;
  name?: string;
  index?: number;
};
export function summary(
  campaign: Address,
  role: CampaignRow["role"],
  value: ReturnType<ReturnType<typeof getCampaignDecoder>["decode"]>,
): CampaignRow {
  return {
    campaign,
    role,
    count: value.taskCount,
    submitted: value.submittedCount,
    open: value.status === CampaignStatus.Open,
  };
}
export async function discover(rpc: Rpc, actor: Address) {
  const scan = (size: number, offset: number) =>
    rpc
      .getProgramAccounts(LABELVAULT_PROGRAM_ADDRESS, {
        commitment: "confirmed",
        encoding: "base64",
        filters: [
          { dataSize: BigInt(size) },
          {
            memcmp: {
              offset: BigInt(offset),
              bytes: actor as unknown as Base58EncodedBytes,
              encoding: "base58",
            },
          },
        ],
      })
      .send();
  const [owned, access] = await Promise.all([scan(getCampaignSize(), 8), scan(getTrainerAccessSize(), 40)]);
  const rows: CampaignRow[] = [];
  for (const { pubkey, account } of owned) {
    const bytes = fromBase64(account.data[0]);
    if (hex(bytes.slice(0, 8)) !== hex(CAMPAIGN_DISCRIMINATOR)) continue;
    const c = getCampaignDecoder().decode(bytes);
    if (c.owner === actor && pubkey === (await campaignPda(actor, c.campaignId)))
      rows.push(summary(pubkey, "owner", c));
  }
  const keys: Address[] = [];
  for (const { pubkey, account } of access) {
    const bytes = fromBase64(account.data[0]);
    if (hex(bytes.slice(0, 8)) !== hex(TRAINER_ACCESS_DISCRIMINATOR)) continue;
    const a = getTrainerAccessDecoder().decode(bytes);
    if (a.trainer === actor && pubkey === (await trainerAccessPda(a.campaign, actor))) keys.push(a.campaign);
  }
  for (let i = 0; i < keys.length; i += 100) {
    const batch = keys.slice(i, i + 100);
    const { value } = await rpc
      .getMultipleAccounts(batch, { encoding: "base64", commitment: "confirmed" })
      .send();
    for (const [index, account] of value.entries()) {
      if (!account || account.owner !== LABELVAULT_PROGRAM_ADDRESS) continue;
      const bytes = fromBase64(account.data[0]);
      if (bytes.length !== getCampaignSize() || hex(bytes.slice(0, 8)) !== hex(CAMPAIGN_DISCRIMINATOR))
        continue;
      const c = getCampaignDecoder().decode(bytes);
      if (c.owner !== actor && batch[index] === (await campaignPda(c.owner, c.campaignId)))
        rows.push(summary(batch[index], "trainer", c));
    }
  }
  return rows;
}
