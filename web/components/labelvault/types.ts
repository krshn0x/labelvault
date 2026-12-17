import { getWallets } from "@wallet-standard/app";

export type Provider = ReturnType<ReturnType<typeof getWallets>["get"]>[number];
export type Account = Provider["accounts"][number];
export type WalletConnection = { provider: Provider; account: Account };

export type WorkspaceSeat = "Campaigns" | "My campaigns" | "Review desk" | "Administration";

export const shortAddress = (text: string, head = 5, tail = 5) =>
  text.length <= head + tail + 1 ? text : `${text.slice(0, head)}…${text.slice(-tail)}`;

export const formatUnits = (value: string | bigint | null | undefined) => {
  if (value === null || value === undefined) return "—";
  try {
    return BigInt(value).toLocaleString("en-US");
  } catch {
    return String(value);
  }
};

export function formatScaledUnits(value: string | bigint, decimals: number): string {
  const amount = BigInt(value);
  if (decimals <= 0) return amount.toLocaleString("en-US");
  const base = 10n ** BigInt(decimals);
  const whole = amount / base;
  const frac = (amount % base).toString().padStart(decimals, "0").replace(/0+$/, "");
  return frac ? `${whole.toLocaleString("en-US")}.${frac}` : whole.toLocaleString("en-US");
}
