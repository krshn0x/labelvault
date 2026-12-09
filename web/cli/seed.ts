// Session 1 of the devnet demo: prepare the protocol, fund a campaign, submit and review.
// Session 2 (cli/finish-devnet.ts) settles, claims, exports and cleans up after the window.
import { homedir } from "node:os";
import { join } from "node:path";
import { draftSeed, devnetProof } from "./seed-workflow";
import { fixture, loadSigner, log } from "./fixture";
import { loadIdentities } from "./identity";
import { assertSameIdentities, demoStatePath, readState, recorder, writeState, type DemoState } from "./demo-state";
import { assertSitePinned } from "./site-client";
import { DEVNET_RPC, configPda, rpcFor } from "../shared/chain";
import { DEVNET_GENESIS_HASH, verifyDevnetRpc } from "../shared/network";
import { LABELVAULT_PROGRAM_ADDRESS } from "../shared/generated";

const rpcUrl = process.env.LABELVAULT_DEVNET_RPC ?? DEVNET_RPC;
const rpc = rpcFor(rpcUrl);
await verifyDevnetRpc(rpc);
const payer = await loadSigner(process.env.LABELVAULT_KEYPAIR ?? join(homedir(), ".config/solana/id.json"));
const identityDir = process.env.LABELVAULT_IDENTITY_DIR;
if (!identityDir) throw new Error("Set LABELVAULT_IDENTITY_DIR; reviewer fees cannot be claimed in session 2 without persistent keys");
const ids = await loadIdentities(identityDir, { exclude: [payer.address] });
const identity = { admin: payer.address, mint: ids.mint.address, trainer: ids.trainer.address,
  reviewers: ids.reviewers.map(r => r.address) };

const statePath = demoStatePath();
const previous = await readState(statePath);
if (previous) {
  assertSameIdentities(previous, identity);
  if (previous.campaign) {
    throw new Error(`${statePath} already records campaign ${previous.campaign.address}; run npm run finish:devnet, or move the file to start a new demo`);
  }
}
const site = process.env.LABELVAULT_SITE ?? null;
// The API's default mint must be the CLI's mint; checked before any transaction.
if (site) await assertSitePinned(site, rpc, { program: LABELVAULT_PROGRAM_ADDRESS, mint: ids.mint.address });

const state: DemoState = previous ?? {
  version: 1, network: "devnet", genesisHash: DEVNET_GENESIS_HASH, program: LABELVAULT_PROGRAM_ADDRESS,
  config: await configPda(), admin: payer.address, treasury: null, buyback: null, windowSeconds: null,
  mint: ids.mint.address, identities: { trainer: identity.trainer, reviewers: identity.reviewers },
  site, campaign: null, transactions: [], finish: null,
};
state.site = site;
await writeState(statePath, state);

// Treasury and buyback are permanent: prepare() refuses to initialize without both.
const f = await fixture(rpcUrl, payer, { owner: payer, caller: payer, trainer: ids.trainer,
  reviewers: [...ids.reviewers], mint: ids.mint, treasuryWallet: process.env.LABELVAULT_TREASURY,
  buybackWallet: process.env.LABELVAULT_BUYBACK, onTransaction: recorder(statePath, state, 1) });
const config = await f.prepare();
Object.assign(state, { treasury: config.treasuryWallet, buyback: config.buybackWallet,
  windowSeconds: Number(config.approvalWindowSecs) });
await writeState(statePath, state);
log({ program: LABELVAULT_PROGRAM_ADDRESS, mint: f.mint, admin: config.admin, treasury: config.treasuryWallet,
  buyback: config.buybackWallet, reviewers: identity.reviewers, windowSeconds: config.approvalWindowSecs });

const evidence = site ? await draftSeed(f, site) : await devnetProof(f);
state.campaign = { address: evidence.campaign, campaignId: evidence.campaignId, taskCount: evidence.taskCount,
  escrow: evidence.escrow, submissions: evidence.submissions.map(({ taskIndex, submission, answer, settlesAfter }) =>
    ({ taskIndex, submission, answer, settlesAfter })) };
await writeState(statePath, state);
log({ state: statePath, campaign: state.campaign.address, settlesAfter: state.campaign.submissions.map(s => s.settlesAfter) });
