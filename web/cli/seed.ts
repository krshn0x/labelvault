// Session 1 of the devnet demo: prepare the protocol, fund a campaign, submit and review.
// Session 2 (cli/finish-devnet.ts) settles, claims, exports and cleans up after the window.
import { requireDeployedBuild } from "./program-release";
import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join } from "node:path";
import { seedCampaign } from "./seed-workflow";
import { fixture, loadSigner, log } from "./fixture";
import { loadIdentities } from "./identity";
import { assertSameIdentities, demoStatePath, lockDemoState, readState, recorder, writeState, type DemoState } from "./demo-state";
import { assertSitePinned } from "./site-client";
import { DEVNET_RPC, configPda, rpcFor } from "../shared/chain";
import { DEVNET_GENESIS_HASH, verifyDevnetRpc } from "../shared/network";
import { LABELVAULT_PROGRAM_ADDRESS } from "../shared/generated";

const rpcUrl = process.env.LABELVAULT_DEVNET_RPC ?? DEVNET_RPC;
const rpc = rpcFor(rpcUrl);
await verifyDevnetRpc(rpc);
await requireDeployedBuild(rpc);
const payer = await loadSigner(process.env.LABELVAULT_KEYPAIR ?? join(homedir(), ".config/solana/id.json"));
const identityDir = process.env.LABELVAULT_IDENTITY_DIR;
if (!identityDir) throw new Error("Set LABELVAULT_IDENTITY_DIR; reviewer fees cannot be claimed in session 2 without persistent keys");
const ids = await loadIdentities(identityDir, { exclude: [payer.address] });
const identity = { admin: payer.address, mint: ids.mint.address, trainer: ids.trainer.address,
  reviewers: ids.reviewers.map(r => r.address) };

const statePath = demoStatePath();
await lockDemoState(statePath);
const previous = await readState(statePath);
if (previous) {
  assertSameIdentities(previous, identity);
  if (previous.campaign) {
    throw new Error(`${statePath} already records campaign ${previous.campaign.address}; run npm run finish:devnet, or move the file to start a new demo`);
  }
}
const site = process.env.LABELVAULT_SITE ?? previous?.site ?? null;
if (previous && previous.site !== site) throw new Error("Resume with the site recorded in the demo state");
if (previous && !previous.pendingSeed && previous.transactions.length) {
  throw new Error("Legacy partial demo: reconcile its recorded transactions before starting another campaign");
}
// The API's default mint must be the CLI's mint; checked before any transaction.
if (site) await assertSitePinned(site, rpc, { program: LABELVAULT_PROGRAM_ADDRESS, mint: ids.mint.address });

const state: DemoState = previous ?? {
  version: 1, network: "devnet", genesisHash: DEVNET_GENESIS_HASH, program: LABELVAULT_PROGRAM_ADDRESS,
  config: await configPda(), admin: payer.address, treasury: null, buyback: null, windowSeconds: null,
  mint: ids.mint.address, identities: { trainer: identity.trainer, reviewers: identity.reviewers },
  site, campaign: null, transactions: [], finish: null,
};
state.pendingSeed ??= { campaignId: (BigInt(Date.now()) * 1_000n).toString(), drafts: {} };
await writeState(statePath, state);

// Treasury and buyback are explicit configuration choices: prepare() refuses to initialize without both.
const f = await fixture(rpcUrl, payer, { owner: payer, caller: payer, trainer: ids.trainer,
  reviewers: [...ids.reviewers], mint: ids.mint, treasuryWallet: process.env.LABELVAULT_TREASURY,
  buybackWallet: process.env.LABELVAULT_BUYBACK, onTransaction: recorder(statePath, state, 1) });
const config = state.windowSeconds === null ? await f.prepare() : await f.ledger.config();
assert(config, "The recorded protocol configuration is missing");
if (state.windowSeconds !== null) {
  assert.equal(config.admin, state.admin);
  assert.equal(config.treasuryWallet, state.treasury);
  assert.equal(config.buybackWallet, state.buyback);
  assert.equal(config.approvalWindowSecs, BigInt(state.windowSeconds));
}
Object.assign(state, { treasury: config.treasuryWallet, buyback: config.buybackWallet,
  windowSeconds: Number(config.approvalWindowSecs) });
await writeState(statePath, state);
log({ program: LABELVAULT_PROGRAM_ADDRESS, mint: f.mint, admin: config.admin, treasury: config.treasuryWallet,
  buyback: config.buybackWallet, reviewers: identity.reviewers, windowSeconds: config.approvalWindowSecs });

state.campaign = await seedCampaign(f, site, state.pendingSeed, () => writeState(statePath, state));
delete state.pendingSeed;
await writeState(statePath, state);
log({ state: statePath, campaign: state.campaign.address, settlesAfter: state.campaign.submissions.map(s => s.settlesAfter) });
