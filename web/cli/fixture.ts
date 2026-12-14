import assert from "node:assert/strict";
import {
  appendTransactionMessageInstructions, createKeyPairSignerFromBytes, createTransactionMessage,
  generateKeyPairSigner, getBase64EncodedWireTransaction, getSignatureFromTransaction, lamports,
  pipe, setTransactionMessageFeePayerSigner, setTransactionMessageLifetimeUsingBlockhash,
  signTransactionMessageWithSigners, type Address, type Instruction, type KeyPairSigner,
} from "@solana/kit";
import { readFile } from "node:fs/promises";
import {
  fetchMint, fetchMaybeToken, getInitializeMint2Instruction, getMintSize, getMintToInstruction,
  getTransferInstruction, TOKEN_PROGRAM_ADDRESS,
} from "@solana-program/token";
import { getCreateAccountInstruction, getTransferSolInstruction } from "@solana-program/system";
import {
  programDataPda, trainerAccessPda, APPROVAL_WINDOW, asAddress, ata, campaignPda, chain, configPda, ensureAta, fromBase64,
  hashText, reviewPda, reviewerPda, rpcFor, submissionPda, unhex, type Rpc,
} from "../shared/chain";
import * as ix from "../shared/generated";
import { initializationWallets, isLoopbackUrl } from "../shared/network";

export const REWARD = 1_000_000n;
export const PRICE = 2_500_000n;
export const FEE = 250_000n;
export const SHARE = 375_000n;
export const PAYOUT = REWARD + SHARE * 2n;
export const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
export const isLocal = isLoopbackUrl;
export const log = (value: object) => console.log(JSON.stringify(value, (_, v) => typeof v === "bigint" ? v.toString() : v));
export async function loadSigner(path: string) {
  return createKeyPairSignerFromBytes(Uint8Array.from(JSON.parse(await readFile(path, "utf8"))));
}

async function surfpoolRpc(url: string, method: string, params: unknown[]) {
  assert(isLocal(url), "Surfpool controls require a loopback RPC URL");
  const response = await fetch(url, { method: "POST", headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }) });
  assert(response.ok, `Surfpool ${method} returned HTTP ${response.status}`);
  const payload = await response.json() as { result?: unknown; error?: { message: string } };
  assert(!payload.error, `Surfpool ${method}: ${payload.error?.message}`);
  return payload.result;
}

export async function localTestPayer(url: string) {
  assert(isLocal(url), "The test payer requires a loopback RPC URL");
  const rpc = rpcFor(url);
  const program = await rpc.getAccountInfo(ix.LABELVAULT_PROGRAM_ADDRESS, { encoding: "base64" }).send();
  if (!program.value) {
    const artifact = await readFile(new URL("../../target/deploy/labelvault.so", import.meta.url));
    await surfpoolRpc(url, "surfnet_writeProgram", [ix.LABELVAULT_PROGRAM_ADDRESS, artifact.toString("hex"), 0]);
  } else {
    assert(program.value.executable, "The configured LabelVault address is occupied by a non-executable account");
  }
  const path = process.env.LABELVAULT_KEYPAIR;
  if (path) return loadSigner(path);
  assert.equal(await chain(rpc, "confirmed").config(), null,
    "Start a fresh Surfpool instance or set LABELVAULT_KEYPAIR to its existing local admin");
  const payer = await generateKeyPairSigner();
  await surfpoolRpc(url, "surfnet_setAccount", [payer.address, { lamports: 10_000_000_000 }]);
  await surfpoolRpc(url, "surfnet_setProgramAuthority", [ix.LABELVAULT_PROGRAM_ADDRESS, payer.address]);
  return payer;
}

class SimulationError extends Error {
  constructor(public logs: readonly string[], error: unknown) {
    super(logs.find(line => line.includes("Error Code:")) ?? JSON.stringify(error));
  }
}

export async function send(rpc: Rpc, payer: KeyPairSigner, name: string, instructions: Instruction[],
  options: { quiet?: boolean; reject?: string | RegExp; version?: 0 | 1 } = {}) {
  const { value: blockhash } = await rpc.getLatestBlockhash({ commitment: "confirmed" }).send();
  const tx = await pipe(
    createTransactionMessage({ version: options.version ?? 0 }),
    m => setTransactionMessageFeePayerSigner(payer, m),
    m => setTransactionMessageLifetimeUsingBlockhash(blockhash, m),
    m => appendTransactionMessageInstructions(instructions, m),
    signTransactionMessageWithSigners,
  );
  const wire = getBase64EncodedWireTransaction(tx);
  const { value } = await rpc.simulateTransaction(wire, {
    encoding: "base64", sigVerify: true, commitment: "confirmed",
  }).send();
  if (options.reject) {
    assert(value.err, `${name} unexpectedly passed simulation`);
    const logs = value.logs?.join("\n") ?? "";
    assert.match(logs, typeof options.reject === "string" ? new RegExp(options.reject) : options.reject, name);
    if (!options.quiet) log({ check: name, rejected: true, error: logs.split("\n").find(line => line.includes("Error Code:")) ?? value.err });
    return null;
  }
  if (value.err) throw new SimulationError(value.logs ?? [], value.err);
  const signature = getSignatureFromTransaction(tx);
  const result = await rpc.sendTransaction(wire, { encoding: "base64", preflightCommitment: "confirmed", maxRetries: 3n }).send();
  assert.equal(result, signature);
  for (let attempt = 0; attempt < 80; attempt++) {
    const { value: [status] } = await rpc.getSignatureStatuses([signature]).send();
    if (status?.err) throw new Error(`${name} failed: ${JSON.stringify(status.err)}`);
    if (status?.confirmationStatus === "confirmed" || status?.confirmationStatus === "finalized") {
      if (!options.quiet) log({ transaction: name, signature });
      return signature;
    }
    await sleep(250);
  }
  throw new Error(`${name} did not confirm: ${signature}`);
}

export async function fixture(url: string, admin: KeyPairSigner, settings: {
  localRehearsal?: boolean; reviewers?: KeyPairSigner[]; owner?: KeyPairSigner; trainer?: KeyPairSigner; mint?: KeyPairSigner;
  treasuryWallet?: string; buybackWallet?: string; caller?: KeyPairSigner;
  onTransaction?: (label: string, signature: string) => Promise<void>;
} = {}) {
  const rpc = rpcFor(url);
  const ledger = chain(rpc, "confirmed");
  const [generatedOwner, generatedTrainer, treasury, buyback, generatedCaller, r1, r2, r3, generatedMint] =
    await Promise.all(Array.from({ length: 9 }, () => generateKeyPairSigner()));
  const owner = settings.owner ?? generatedOwner;
  const trainer = settings.trainer ?? generatedTrainer;
  const caller = settings.caller ?? generatedCaller;
  const reviewers = settings.reviewers ?? [r1, r2, r3];
  const mintSigner = settings.mint ?? generatedMint;
  const mint = mintSigner.address;
  const config = await configPda();
  const shares = { admin, config, trainerBps: 4_000, reviewerBps: 3_000, treasuryBps: 1_500, buybackBps: 1_500,
    approvalWindowSecs: APPROVAL_WINDOW };
  const transact = async (payer: KeyPairSigner, label: string, instructions: Instruction[], options?: Parameters<typeof send>[4]) => {
    const signature = await send(rpc, payer, label, instructions, options);
    if (signature) await settings.onTransaction?.(label, signature);
    return signature;
  };
  const tokenAddress = (wallet: KeyPairSigner) => ata(wallet.address, mint);
  const balance = async (key: Address) => {
    const account = await fetchMaybeToken(rpc, key, { commitment: "confirmed" });
    return account.exists ? account.data.amount : 0n;
  };

  async function prepare(testInvalidConfig = false) {
    const previous = await ledger.config();
    // Throws before any transaction when a non-loopback config would get unconfirmed wallets.
    const wallets = previous ? null : initializationWallets(url, settings.treasuryWallet, settings.buybackWallet, settings.localRehearsal);
    const base = { ...shares, programData: await programDataPda(), treasuryWallet: wallets?.treasury ?? treasury.address, buybackWallet: wallets?.buyback ?? buyback.address };
    if (!previous) {
      if (testInvalidConfig) {
        const badSettings = [
          ["REQ-02 bad share total", { buybackBps: 1_000 }, "InvalidShares"],
          ["REQ-02 u16 wrap", { trainerBps: 40_000, reviewerBps: 30_000, treasuryBps: 4_000, buybackBps: 1_536 }, "InvalidShares"],
          ["REQ-03 zero trainer share", { trainerBps: 0, reviewerBps: 7_000 }, "ZeroTrainerShare"],
          ["REQ-04 zero second window", { approvalWindowSecs: 0n }, "WindowNotPositive"],
          ["REQ-04 negative window", { approvalWindowSecs: -1n }, "WindowNotPositive"],
          ["REQ-62 over 30 days", { approvalWindowSecs: 2_592_001n }, "WindowTooLong"],
        ] as const;
        for (const [label, override, reject] of badSettings) {
          await transact(admin, label, [ix.getInitializeConfigInstruction({ ...base, ...override })], { reject });
          assert.equal(await ledger.config(), null);
        }
      }
      await transact(admin, "Initialize reviewed 72-hour configuration", [ix.getInitializeConfigInstruction(base)]);
    } else {
      assert.equal(previous.admin, admin.address, "Existing configuration must belong to this payer");
      if (settings.treasuryWallet) assert.equal(previous.treasuryWallet, settings.treasuryWallet, "Existing treasury differs from LABELVAULT_TREASURY");
      if (settings.buybackWallet) assert.equal(previous.buybackWallet, settings.buybackWallet, "Existing buyback differs from LABELVAULT_BUYBACK");
    }
    const actual = await ledger.config();
    assert(actual);
    for (const field of ["trainerBps", "reviewerBps", "treasuryBps", "buybackBps", "approvalWindowSecs"] as const) {
      assert.equal(actual[field], base[field]);
    }
    if (!previous) {
      assert.equal(actual.admin, admin.address);
      assert.equal(actual.treasuryWallet, base.treasuryWallet);
      assert.equal(actual.buybackWallet, base.buybackWallet);
    }
    const funded = [...new Set([owner, trainer, caller, ...reviewers])].filter(w => w.address !== admin.address);
    const transfers: Instruction[] = [];
    for (const wallet of funded) {
      const { value } = await rpc.getBalance(wallet.address, { commitment: "confirmed" }).send();
      if (value < 25_000_000n) transfers.push(getTransferSolInstruction({
        source: admin, destination: wallet.address, amount: lamports(25_000_000n - value),
      }));
    }
    if (transfers.length) await transact(admin, "Fund synthetic wallets with dev/test SOL", transfers);
    const approve = async (actor: KeyPairSigner, reviewer: KeyPairSigner) =>
      ix.getApproveReviewerInstruction({ admin: actor, config, reviewer: reviewer.address, reviewerProfile: await reviewerPda(reviewer.address) });
    if (testInvalidConfig) {
      await transact(owner, "REQ-05 repeat setup", [ix.getInitializeConfigInstruction({ ...base, admin: owner })], { reject: /already in use|AlreadyInitialized/i });
      await transact(owner, "REQ-06 non-admin approval", [await approve(owner, caller)], { reject: "NotAdmin" });
      assert.equal(await ledger.reviewer(caller.address), false);
    }
    for (const reviewer of reviewers) {
      if (!await ledger.reviewer(reviewer.address)) await transact(admin, `Approve reviewer ${reviewer.address}`, [await approve(admin, reviewer)]);
      assert.equal(await ledger.reviewer(reviewer.address), true);
    }
    if (testInvalidConfig) {
      await transact(admin, "REQ-08 duplicate profile", [await approve(admin, reviewers[0])], { reject: /already in use|ReviewerAlreadyApproved/i });
      await transact(admin, "Approve trainer for self-review refusal test", [await approve(admin, trainer)]);
    }
    const ownerToken = await tokenAddress(owner);
    const size = BigInt(getMintSize());
    const rent = await rpc.getMinimumBalanceForRentExemption(size, { commitment: "confirmed" }).send();
    if (!(await rpc.getAccountInfo(mint, { commitment: "confirmed", encoding: "base64" }).send()).value) {
      await transact(admin, "Create and fund six-decimal test mint", [
        getCreateAccountInstruction({ payer: admin, newAccount: mintSigner, lamports: rent, space: size, programAddress: TOKEN_PROGRAM_ADDRESS }),
        getInitializeMint2Instruction({ mint, decimals: 6, mintAuthority: admin.address, freezeAuthority: null }),
        await ensureAta(admin, owner.address, mint),
        getMintToInstruction({ mint, token: ownerToken, mintAuthority: admin, amount: 30_000_000n }),
      ]);
    }
    const mintData = await fetchMint(rpc, mint, { commitment: "confirmed" });
    assert.equal(mintData.data.decimals, 6);
    assert.equal(mintData.data.freezeAuthority.__option, "None");
    return actual;
  }

  async function open(id: bigint, count: number) {
    const campaign = await campaignPda(owner.address, id);
    const escrow = await ata(campaign, mint);
    const ownerToken = await tokenAddress(owner);
    const create = (trainerReward = REWARD, taskCount = count, override: Partial<Parameters<typeof ix.getCreateCampaignInstruction>[0]> = {}) =>
      ix.getCreateCampaignInstruction({ owner, config, mint, campaign, escrow, ownerToken, campaignId: id,
        trainerReward, taskCount, ...override });
    const keys = await Promise.all(Array.from({ length: count }, (_, i) => submissionPda(campaign, i)));
    const submit = async (index: number, signer = trainer, fingerprint?: Uint8Array) =>
      ix.getSubmitAnswerInstruction({ trainer: signer, campaign, trainerAccess: await trainerAccessPda(campaign, signer.address), submission: await submissionPda(campaign, index),
        taskIndex: index, answerHash: fingerprint ?? unhex(await hashText(`Synthetic answer ${id}/${index}`)) });
    const review = async (index: number, signer: KeyPairSigner, approve: boolean, rating = 4, fingerprint?: Uint8Array) => {
      const submission = keys[index];
      return ix.getSubmitReviewInstruction({ reviewer: signer, reviewerProfile: await reviewerPda(signer.address),
        campaign, submission, review: await reviewPda(submission, signer.address), approve, rating,
        noteHash: fingerprint ?? unhex(await hashText(`Synthetic note ${id}/${index}/${signer.address}/${approve}`)) });
    };
    const reject = async (index: number, signer = owner, fingerprint?: Uint8Array) => ix.getRejectSubmissionInstruction({
      owner: signer, campaign, submission: keys[index], reasonHash: fingerprint ?? unhex(await hashText("Synthetic owner reason")),
    });
    const settle = async (index: number, overrides: { trainerToken?: Address; treasuryToken?: Address; buybackToken?: Address } = {}) => {
      const cfg = await ledger.config();
      assert(cfg);
      const trainerWallet = trainer.address;
      const targets = [trainerWallet, cfg.treasuryWallet, cfg.buybackWallet];
      return [
        ...await Promise.all([...new Set(targets)].map(payee => ensureAta(caller, payee, mint))),
        ix.getSettleSubmissionInstruction({ caller, config, campaign, submission: keys[index], escrow,
          trainerToken: await ata(trainerWallet, mint), treasuryToken: await ata(cfg.treasuryWallet, mint),
          buybackToken: await ata(cfg.buybackWallet, mint), ...overrides }),
      ];
    };
    const claim = async (index: number, signer: KeyPairSigner, reviewAuthor = signer) => [
      await ensureAta(signer, signer.address, mint),
      ix.getClaimReviewFeeInstruction({ reviewer: signer, campaign, escrow, submission: keys[index],
        review: await reviewPda(keys[index], reviewAuthor.address), reviewerToken: await tokenAddress(signer) }),
    ];
    return {
      campaign, escrow, ownerToken, keys, create, submit, review, reject, settle, claim,
      approveTrainer: async (actor = owner, target = trainer.address) => ix.getApproveTrainerInstruction({
        owner: actor, campaign, trainer: target, trainerAccess: await trainerAccessPda(campaign, target),
      }),
      expire: (index: number, actor = caller) => ix.getExpireSubmissionInstruction({ caller: actor, campaign, submission: keys[index] }),
      close: (signer = owner) => ix.getCloseCampaignInstruction({ owner: signer, campaign }),
      withdraw: (signer = owner) => ix.getWithdrawReleasedInstruction({ owner: signer, campaign, escrow, ownerToken }),
      data: async () => { const data = await ledger.campaign(campaign); assert(data); return data; },
      submissions: () => ledger.submissions(keys, campaign),
      surplus: (amount: bigint) => getTransferInstruction({ source: ownerToken, destination: escrow, authority: owner, amount }),
    };
  }

  async function travel(seconds: bigint) {
    return surfpoolRpc(url, "surfnet_timeTravel", [{ absoluteTimestamp: Number(seconds) * 1000 }]);
  }
  async function clock() {
    const info = await rpc.getAccountInfo(asAddress("SysvarC1ock11111111111111111111111111111111"),
      { commitment: "confirmed", encoding: "base64" }).send();
    assert(info.value);
    const data = fromBase64(info.value.data[0]);
    return new DataView(data.buffer).getBigInt64(32, true);
  }
  return { rpc, ledger, admin, owner, trainer, treasury, buyback, caller, reviewers, mint,
    prepare, open, transact, tokenAddress, balance, travel, clock };
}
