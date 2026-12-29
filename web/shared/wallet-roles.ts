import { address, createNoopSigner, type Address, type Instruction } from "@solana/kit";
import {
  APPROVAL_WINDOW,
  ata,
  campaignPda,
  chain,
  configPda,
  ensureAta,
  hashText,
  hex,
  reviewerPda,
  reviewPda,
  submissionPda,
  trainerAccessPda,
  unhex,
  type Rpc,
} from "./chain";
import * as ix from "./generated";
import { SubmissionStatus as Status, CampaignStatus } from "./generated";
import {
  authority,
  fundCampaign,
  initialize,
  shares,
  units,
  mintDecimals,
  WRAPPED_SOL,
  temporarySol,
  sol,
  type Plan,
} from "./wallet-funding";
import { getTokenSize } from "@solana-program/token";
import { MAX_TASKS } from "./dataset";

export type Dataset = { name: string; campaign: Address; prompts: string[]; answers: string[] };
export function dataset(input: unknown): Dataset {
  const parsed = input as Dataset;
  const valid = (v: unknown, max: number) => typeof v === "string" && v.length <= max;
  if (
    !parsed ||
    typeof parsed.campaign !== "string" ||
    !Array.isArray(parsed.prompts) ||
    parsed.prompts.length < 1 ||
    parsed.prompts.length > MAX_TASKS ||
    !parsed.prompts.every((v) => valid(v, 2000) && v.trim()) ||
    !Array.isArray(parsed.answers) ||
    parsed.answers.length !== parsed.prompts.length ||
    !parsed.answers.every((v) => valid(v, 8000))
  )
    throw Error("Choose a LabelVault campaign file with 1 to 200 tasks.");
  return {
    name:
      typeof parsed.name === "string" && parsed.name.trim()
        ? parsed.name.trim().slice(0, 90)
        : "Campaign " + parsed.campaign.slice(0, 6),
    campaign: address(parsed.campaign),
    prompts: parsed.prompts,
    answers: parsed.answers,
  };
}

export async function readRoles(rpc: Rpc, actor: Address, data?: Dataset, index = 0) {
  const ledger = chain(rpc, "confirmed");
  const cfg = await ledger.config();
  if (cfg && cfg.approvalWindowSecs !== APPROVAL_WINDOW)
    throw Error("The Devnet program is not configured for a 72-hour owner window. Funding is unavailable.");
  const admin = cfg?.admin === actor;
  const reviewer = !!cfg && (await ledger.reviewer(actor));
  const base = { actor, cfg, admin, reviewer, setup: !cfg && actor === authority };
  if (!cfg || !data) return { ...base, work: null };
  const key = data.campaign;
  const campaign = await ledger.campaign(key);
  if (!campaign)
    throw Error("Campaign not found on Devnet. Check the address or wait for funding to confirm.");
  if (campaign.approvalWindowSecs !== APPROVAL_WINDOW)
    throw Error("Open a campaign with a 72-hour owner window.");
  if (campaign.taskCount !== data.prompts.length || index < 0 || index >= campaign.taskCount)
    throw Error("Task list differs from the on-chain campaign.");
  const keys = await Promise.all(data.prompts.map((_, i) => submissionPda(key, i)));
  const [decimals, hasAccess, subs] = await Promise.all([
    mintDecimals(rpc, campaign.mint),
    ledger.trainerAccess(key, actor),
    ledger.submissions(keys, key),
  ]);
  const answers = await Promise.all(
    subs.map(async (s, i) =>
      s && data.answers[i] && (await hashText(data.answers[i].trim())) === hex(s.answerHash)
        ? data.answers[i].trim()
        : "",
    ),
  );
  const sub = subs[index],
    submission = keys[index];
  const review = sub ? await ledger.review(submission, actor) : null;
  const owner = campaign.owner === actor;
  const open = campaign.status === CampaignStatus.Open;
  // A reviewer profile is global, but a participant can hold only one role here.
  // Keep the conflict check even after a labeller's permission has been revoked.
  const authored = subs.some((item) => item?.trainer === actor);
  const trainer = hasAccess && !owner;
  const eligibleReviewer = reviewer && !owner && !hasAccess && !authored;
  return {
    ...base,
    reviewer: eligibleReviewer,
    work: {
      key,
      decimals,
      index,
      campaign,
      trainer,
      owner,
      sub,
      subs,
      submission,
      review,
      answers,
      open,
      canSubmit: open && trainer && !owner && !sub,
      canReview: eligibleReviewer && !review && sub?.status === Status.AwaitingReview && !!answers[index],
      canClaim: sub?.status === Status.Settled && review?.approve === true && !review.feeClaimed,
    },
  };
}
export type Roles = Awaited<ReturnType<typeof readRoles>>;
export type Request =
  | { kind: "setup" | "claim" | "close" | "withdraw" | "expire" | "settle" }
  | { kind: "fund"; name: string; prompts: string[]; reward: string }
  | { kind: "trainer" | "reviewer"; target: string; revoke: boolean }
  | { kind: "answer" | "veto"; text: string }
  | { kind: "review"; text: string; approve: boolean; rating: number };
export type Proposal = { plan: Plan; save?: Dataset };
function required(text: string) {
  if (!text.trim() || text.length > 8000) throw Error("Enter between 1 and 8,000 characters.");
  return text.trim();
}
function deny(): never {
  throw Error("This wallet or task is no longer eligible. Refresh permissions.");
}
export async function propose(
  rpc: Rpc,
  actor: Address,
  request: Request,
  data?: Dataset,
  index = 0,
): Promise<Proposal> {
  const state = await readRoles(rpc, actor, data, index);
  const { cfg, work } = state;
  const signer = createNoopSigner(actor),
    config = await configPda();
  const action = (title: string, description: string[], ...instructions: Instruction[]): Proposal => ({
    plan: { title, description, instructions },
  });
  if (request.kind === "setup") {
    if (!state.setup) deny();
    return { plan: await initialize(actor) };
  }
  if (!cfg) deny();
  if (request.kind === "fund") {
    // A new campaign has its own owner and permissions. Roles on other campaigns do not apply.
    if (Object.entries(shares).some(([k, v]) => cfg[k as keyof typeof shares] !== v))
      throw Error("Unsupported Devnet fee configuration.");
    const id = crypto.getRandomValues(new BigUint64Array(1))[0];
    const campaign = await campaignPda(actor, id);
    if (!request.name.trim()) throw Error("Enter a campaign name.");
    const save = dataset({
      campaign,
      name: request.name,
      prompts: request.prompts,
      answers: request.prompts.map(() => ""),
    });
    const plan = await fundCampaign(rpc, actor, campaign, id, save.prompts.length, request.reward);
    return { plan, save };
  }
  if (request.kind === "trainer" || request.kind === "reviewer") {
    const target = address(request.target.trim());
    const { revoke } = request;
    const ledger = chain(rpc, "confirmed");
    if (!revoke && (target === work?.campaign.owner || target === "11111111111111111111111111111111"))
      throw Error("Use a different participant’s Solana address.");
    const verb = revoke ? "Revoke" : "Approve";
    if (request.kind === "reviewer") {
      if (!state.admin) deny();
      if (!revoke) {
        if (!work) throw Error("Open the campaign before approving a reviewer.");
        if (
          work.subs.some((item) => item?.trainer === target) ||
          (await ledger.trainerAccess(work.key, target))
        )
          throw Error("This address is a labeller. Use a different reviewer wallet.");
      }
      if ((await ledger.reviewer(target)) !== revoke)
        throw Error(revoke ? "Reviewer is not approved." : "Reviewer is already approved.");
      const params = { admin: signer, config, reviewerProfile: await reviewerPda(target) };
      return action(
        verb + " reviewer",
        [target, "This changes review access across all campaigns."],
        revoke
          ? ix.getRevokeReviewerInstruction(params)
          : ix.getApproveReviewerInstruction({ ...params, reviewer: target }),
      );
    }
    if (!work?.owner || (!work.open && !revoke)) deny();
    if (!revoke) {
      // A reviewer profile is global. Only a vote in this campaign prevents labelling here.
      const submitted = await Promise.all(
        work.subs.flatMap((s) => (s ? [submissionPda(work.key, s.taskIndex)] : [])),
      );
      if (await ledger.hasReview(submitted, target))
        throw Error("This address already reviewed a task here. Use a different labeller wallet.");
    }
    if ((await ledger.trainerAccess(work.key, target)) !== revoke)
      throw Error(revoke ? "Labeller is not approved." : "Labeller is already approved.");
    const params = {
      owner: signer,
      campaign: work.key,
      trainerAccess: await trainerAccessPda(work.key, target),
    };
    return action(
      verb + " labeller",
      [target, "Only campaign " + work.key],
      revoke
        ? ix.getRevokeTrainerInstruction(params)
        : ix.getApproveTrainerInstruction({ ...params, trainer: target }),
    );
  }
  if (!work || !data) deny();
  const { campaign: c, key: campaign, sub, submission, owner } = work;
  const { mint } = c,
    escrow = await ata(campaign, mint);
  const task = "Task " + (index + 1) + " · " + campaign;
  if (request.kind === "answer") {
    if (!work.canSubmit) deny();
    const text = required(request.text),
      answerHash = await hashText(text);
    const answers = [...data.answers];
    answers[index] = text;
    return {
      ...action(
        "Submit label",
        [task, text, "Fingerprint " + answerHash],
        ix.getSubmitAnswerInstruction({
          trainer: signer,
          trainerAccess: await trainerAccessPda(campaign, actor),
          campaign,
          submission,
          taskIndex: index,
          answerHash: unhex(answerHash),
        }),
      ),
      save: { ...data, answers },
    };
  }
  const decimals = work.decimals;
  async function receive(amount: bigint, instruction: (destination: Address) => Instruction) {
    if (mint !== WRAPPED_SOL)
      return {
        description: [units(amount, decimals) + " to " + actor, "Mint " + mint],
        instructions: [await ensureAta(signer, actor, mint), instruction(await ata(actor, mint))],
      };
    const rent = await rpc.getMinimumBalanceForRentExemption(BigInt(getTokenSize())).send();
    const temp = await temporarySol(actor, rent);
    return {
      description: [
        sol(amount) + " to " + actor,
        "Temporary rent of " + sol(rent) + " returns when SOL is unwrapped.",
      ],
      instructions: [...temp.prepare, instruction(temp.account), temp.close],
    };
  }
  if (request.kind === "withdraw") {
    if (!owner || !c.released) deny();
    const payout = await receive(c.released, (ownerToken) =>
      ix.getWithdrawReleasedInstruction({ owner: signer, campaign, escrow, ownerToken }),
    );
    return action("Withdraw released funds", payout.description, ...payout.instructions);
  }
  if (request.kind === "close") {
    if (!owner || !work.open) deny();
    return action(
      "Close campaign",
      [campaign, "Stops new submissions and releases unsubmitted task funds."],
      ix.getCloseCampaignInstruction({ owner: signer, campaign }),
    );
  }
  if (!sub) deny();
  const review = await reviewPda(submission, actor);
  if (request.kind === "review") {
    if (!work.canReview || !Number.isInteger(request.rating) || request.rating < 1 || request.rating > 5)
      deny();
    const note = required(request.text);
    return action(
      request.approve ? "Approve answer" : "Reject answer",
      [task, request.rating + "/5 · " + note],
      ix.getSubmitReviewInstruction({
        reviewer: signer,
        reviewerProfile: await reviewerPda(actor),
        campaign,
        submission,
        review,
        approve: request.approve,
        rating: request.rating,
        noteHash: unhex(await hashText(note)),
      }),
    );
  }
  if (request.kind === "veto") {
    if (!owner || sub.status !== Status.Accepted) deny();
    const reason = required(request.text);
    return action(
      "Veto answer",
      [task, reason],
      ix.getRejectSubmissionInstruction({
        owner: signer,
        campaign,
        submission,
        reasonHash: unhex(await hashText(reason)),
      }),
    );
  }
  if (request.kind === "expire") {
    if (sub.status !== Status.AwaitingReview) deny();
    return action(
      "Expire unanswered review",
      [task, "Release the task budget back to the owner."],
      ix.getExpireSubmissionInstruction({ caller: signer, campaign, submission }),
    );
  }
  if (request.kind === "claim") {
    if (!work.canClaim) deny();
    const payout = await receive(c.reviewFee, (reviewerToken) =>
      ix.getClaimReviewFeeInstruction({
        reviewer: signer,
        campaign,
        submission,
        review,
        escrow,
        reviewerToken,
      }),
    );
    return action("Claim review fee", [task, ...payout.description], ...payout.instructions);
  }
  if (request.kind === "settle") {
    if (sub.status !== Status.Accepted) deny();
    const dest = [sub.trainer, cfg.treasuryWallet, cfg.buybackWallet];
    const [trainerToken, treasuryToken, buybackToken] = await Promise.all(dest.map((d) => ata(d, mint)));
    return action(
      "Settle submission",
      [
        task,
        mint === WRAPPED_SOL ? "Recipients receive wrapped SOL on Devnet." : "Mint " + mint,
        ...dest.map(
          (d, i) => units([c.reward, c.treasuryShare, c.buybackShare][i], work.decimals) + " to " + d,
        ),
      ],
      ...(await Promise.all([...new Set(dest)].map((d) => ensureAta(signer, d, mint)))),
      ix.getSettleSubmissionInstruction({
        caller: signer,
        config,
        campaign,
        submission,
        escrow,
        trainerToken,
        treasuryToken,
        buybackToken,
      }),
    );
  }
  return deny();
}
