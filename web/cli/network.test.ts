import assert from "node:assert/strict";
import test from "node:test";
import {
  DEVNET_GENESIS_HASH, MAINNET_GENESIS_HASH, NetworkError, TESTNET_GENESIS_HASH,
  assertDevnetGenesis, initializationWallets, verifyDevnetRpc,
} from "../shared/network";

const TREASURY = "11111111111111111111111111111112";
const BUYBACK = "SysvarRent111111111111111111111111111111111";
const rpcReporting = (hash: string) => ({ getGenesisHash: () => ({ send: async () => hash }) });

test("the complete devnet genesis hash is accepted", async () => {
  assert.equal(DEVNET_GENESIS_HASH, "EtWTRABZaYq6iMfeYKouRu166VU2xqa1wcaWoxPkrZBG");
  assert.doesNotThrow(() => assertDevnetGenesis(DEVNET_GENESIS_HASH));
  await verifyDevnetRpc(rpcReporting(DEVNET_GENESIS_HASH));
});

test("mainnet and testnet genesis hashes are rejected by name", async () => {
  assert.throws(() => assertDevnetGenesis(MAINNET_GENESIS_HASH), e => e instanceof NetworkError && /mainnet-beta/.test(e.message));
  assert.throws(() => assertDevnetGenesis(TESTNET_GENESIS_HASH), e => e instanceof NetworkError && /testnet/.test(e.message));
  await assert.rejects(verifyDevnetRpc(rpcReporting(MAINNET_GENESIS_HASH)), NetworkError);
});

test("truncated and unexpected genesis hashes are rejected", () => {
  for (const hash of [
    "EtWTRABZaYq6iMfeYKouRu166VU2xqa1", // the previous truncated constant
    DEVNET_GENESIS_HASH.slice(0, -1),
    `${DEVNET_GENESIS_HASH}A`,
    DEVNET_GENESIS_HASH.toLowerCase(),
    "8E9rvCKLFQia2Y35HXjjpWzj8weVo44K7c2VRgfvGLFK", // arbitrary local validator
    "",
  ]) {
    assert.throws(() => assertDevnetGenesis(hash), e => e instanceof NetworkError && /unexpected network/.test(e.message), hash);
  }
});

test("devnet initialization requires both treasury and buyback from configuration", () => {
  const devnet = "https://api.devnet.solana.com";
  for (const [treasury, buyback] of [[undefined, undefined], ["", ""], [TREASURY, undefined], [undefined, BUYBACK]]) {
    assert.throws(() => initializationWallets(devnet, treasury, buyback), NetworkError);
  }
  assert.throws(() => initializationWallets(devnet, "not-an-address", BUYBACK), /LABELVAULT_TREASURY is not a valid/);
  assert.deepEqual(initializationWallets(devnet, TREASURY, BUYBACK), { treasury: TREASURY, buyback: BUYBACK });
});

test("only a loopback validator may fall back to throwaway wallets", () => {
  assert.throws(() => initializationWallets("http://127.0.0.1:18899"), NetworkError);
  assert.equal(initializationWallets("http://127.0.0.1:18899", undefined, undefined, true), null);
  assert.throws(() => initializationWallets("http://127.0.0.1:18899", TREASURY), NetworkError);
  assert.deepEqual(initializationWallets("http://localhost:18899", TREASURY, BUYBACK), { treasury: TREASURY, buyback: BUYBACK });
});
