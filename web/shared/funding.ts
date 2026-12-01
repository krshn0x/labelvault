export const MAX_TOKEN_AMOUNT = 2n ** 64n - 1n;
const BASIS_POINTS = 10_000n;

type Shares = { trainerBps: number; reviewerBps: number; treasuryBps: number; buybackBps: number };

export function campaignFunding(trainerReward: bigint, taskCount: number, shares: Shares) {
  const denominator = BigInt(shares.trainerBps);
  const pricePerTask = (trainerReward * BASIS_POINTS + denominator - 1n) / denominator;
  const totalDeposit = pricePerTask * BigInt(taskCount);
  if (totalDeposit > MAX_TOKEN_AMOUNT) throw new RangeError("The requested campaign deposit exceeds the SPL token amount limit");
  const share = (bps: number) => pricePerTask * BigInt(bps) / BASIS_POINTS;
  return {
    taskCount, trainerReward, pricePerTask, totalDeposit,
    reviewFee: share(shares.reviewerBps) / 3n,
    treasuryShare: share(shares.treasuryBps),
    buybackShare: share(shares.buybackBps),
  };
}
