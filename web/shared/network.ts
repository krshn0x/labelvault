import { address, type Address } from "@solana/kit";

export const DEVNET_GENESIS_HASH = "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG";
export const MAINNET_GENESIS_HASH = "5eykt4UsFv8P8NJdTREpY1vzqKqZKvdpKuc147dw2N9d";
export const TESTNET_GENESIS_HASH = "4uhcVJyU9pJkvQyS88uRDiswHXSCkY3zQawwpjk2NsNY";
const KNOWN_NETWORKS: Record<string, string> = {
  [MAINNET_GENESIS_HASH]: "mainnet-beta",
  [TESTNET_GENESIS_HASH]: "testnet",
};

export class NetworkError extends Error {}

export const isLoopbackUrl = (url: string) => ["localhost", "127.0.0.1", "[::1]"].includes(new URL(url).hostname);

export function assertDevnetGenesis(hash: string) {
  if (hash === DEVNET_GENESIS_HASH) return;
  const network = KNOWN_NETWORKS[hash] ?? "an unexpected network";
  throw new NetworkError(`Expected Solana devnet (genesis ${DEVNET_GENESIS_HASH}), but the RPC reported ${network} (genesis ${hash})`);
}

export async function verifyDevnetRpc(rpc: { getGenesisHash(): { send(): Promise<string> } }) {
  assertDevnetGenesis(await rpc.getGenesisHash().send());
}

/**
 * Changing treasury and buyback after initialization requires admin authorization.
 * Devnet initialization requires explicit destinations even through a localhost proxy.
 * Only an explicit local rehearsal may generate its own destinations.
 */
export function initializationWallets(rpcUrl: string, treasury?: string, buyback?: string, localRehearsal = false):
  { treasury: Address; buyback: Address } | null {
  if (!treasury && !buyback) {
    if (localRehearsal && isLoopbackUrl(rpcUrl)) return null;
    throw new NetworkError("Refusing to initialize the config: set LABELVAULT_TREASURY and LABELVAULT_BUYBACK to confirmed wallet addresses");
  }
  if (!treasury || !buyback) {
    throw new NetworkError("Refusing to initialize the config: supply both LABELVAULT_TREASURY and LABELVAULT_BUYBACK");
  }
  const parse = (label: string, value: string) => {
    try { return address(value); }
    catch { throw new NetworkError(`${label} is not a valid Solana address`); }
  };
  return { treasury: parse("LABELVAULT_TREASURY", treasury), buyback: parse("LABELVAULT_BUYBACK", buyback) };
}
