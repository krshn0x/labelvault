import assert from "node:assert/strict";
import { homedir } from "node:os";
import { join } from "node:path";
import { mkdir, writeFile } from "node:fs/promises";
import { draftSeed, devnetProof } from "./seed-workflow";
import { fixture, loadSigner, log } from "./fixture";
import { DEVNET_RPC } from "../shared/chain";
import { LABELVAULT_PROGRAM_ADDRESS } from "../shared/generated";

const rpcUrl = process.env.LABELVAULT_DEVNET_RPC ?? DEVNET_RPC;
const payer = await loadSigner(process.env.LABELVAULT_KEYPAIR ?? join(homedir(), ".config/solana/id.json"));
const f = await fixture(rpcUrl, payer, { owner: payer });
const { value: genesis } = { value: await f.rpc.getGenesisHash().send() };
assert.equal(genesis, "EtWTRABZaYq6iMfeYKouRu166VU2xqa1", "The seed must run on Solana devnet");
const config = await f.prepare();
log({ program: LABELVAULT_PROGRAM_ADDRESS, mint: f.mint, admin: config.admin,
  treasury: config.treasuryWallet, buyback: config.buybackWallet, reviewers: f.reviewers.map(r => r.address),
  windowSeconds: config.approvalWindowSecs });

const site = process.env.LABELVAULT_SITE;
const evidence = site ? await draftSeed(f, site) : await devnetProof(f);
const result = { ...evidence, program: LABELVAULT_PROGRAM_ADDRESS, mint: f.mint,
  admin: config.admin, treasury: config.treasuryWallet, buyback: config.buybackWallet,
  reviewers: f.reviewers.map(r => r.address), windowSeconds: Number(config.approvalWindowSecs), site: site ?? null };
await mkdir(new URL("../../.demo/", import.meta.url), { recursive: true });
await writeFile(new URL("../../.demo/devnet.json", import.meta.url), JSON.stringify(result, null, 2));
log(result);
