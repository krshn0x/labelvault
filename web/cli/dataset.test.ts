import assert from "node:assert/strict";
import test from "node:test";
import { DatasetError, MAX_PROMPT_LENGTH, MAX_TASKS, parseDataset } from "../shared/dataset";
import { campaignFunding, MAX_TOKEN_AMOUNT } from "../shared/funding";

test("CSV import keeps task order and reads quoted commas, newlines and quotes", () => {
  const source = '\uFEFFid,prompt\r\n1,"Classify this, please"\r\n\r\n2,"Quote ""good""\r\nwith evidence"';
  assert.deepEqual(parseDataset({ format: "csv", text: source }), ["Classify this, please", 'Quote "good"\nwith evidence']);
});

test("dataset errors identify physical lines and reject the whole import", () => {
  const valid = '{"prompt":"First task"}';
  assert.throws(() => parseDataset({ format: "jsonl", text: `${valid}\n\n{broken\n{"prompt":3}\n` +
    JSON.stringify({ prompt: "a".repeat(MAX_PROMPT_LENGTH + 1) }) }),
  error => error instanceof DatasetError && assert.deepEqual(error.issues.map(issue => issue.line), [3, 4, 5]) === undefined);
  assert.throws(() => parseDataset({ format: "csv", text: 'prompt\n""\n  \nextra,field' }),
    error => error instanceof DatasetError && assert.deepEqual(error.issues.map(issue => issue.line), [2, 4]) === undefined);
  assert.throws(() => parseDataset({ format: "csv", text: 'prompt\n"unfinished\nvalue' }), DatasetError);
  assert.throws(() => parseDataset({ format: "csv", text: 'prompt,prompt\nleft,right' }), DatasetError);
  assert.throws(() => parseDataset({ format: "jsonl", text: `${valid}\n`.repeat(MAX_TASKS + 1) }), DatasetError);
  assert.deepEqual(parseDataset({ format: "jsonl", text: `\n${valid}\n{"prompt":"Second task"}` }), ["First task", "Second task"]);
});

test("funding quotes match the program's rounding and reject overflow", () => {
  const shares = { trainerBps: 4_000, reviewerBps: 3_000, treasuryBps: 1_500, buybackBps: 1_500 };
  assert.deepEqual(campaignFunding(1_000_000n, 3, shares), {
    taskCount: 3, trainerReward: 1_000_000n, pricePerTask: 2_500_000n, totalDeposit: 7_500_000n,
    reviewFee: 250_000n, treasuryShare: 375_000n, buybackShare: 375_000n,
  });
  assert.equal(campaignFunding(1n, 3, shares).totalDeposit, 9n);
  assert.throws(() => campaignFunding(MAX_TOKEN_AMOUNT, 2, shares), RangeError);
});
