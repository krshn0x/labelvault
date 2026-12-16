# LabelVault

LabelVault is a Solana escrow program and web app for human-reviewed AI training data. An organization funds a batch of text prompts up front. Approved trainers submit labels, reviewers judge each answer, and the organization downloads the settled results as JSONL.

A trainer can see that the campaign is funded before taking a task. The owner can inspect a preview and challenge an accepted answer before payment. After settlement, each exported label carries the address and fingerprint of its on-chain submission.

**Solana Devnet** · [Program on Explorer](https://explorer.solana.com/address/5Gcnhh9acVyx2QTG9gtdG1gr4pLJhfTk7RR1wihH6cYn?cluster=devnet) · [Finalized upgrade](https://explorer.solana.com/tx/2duNbhs6obtQZTXBcJ3xXvJbf6NgzVAdW2P6ZzP3m9K5F97tn8834NFtqxkdoHTApH2y58RZE8hEd7Z98fXBzYny?cluster=devnet) · [Test results](#test-results)

**Program ID** `5Gcnhh9acVyx2QTG9gtdG1gr4pLJhfTk7RR1wihH6cYn`

![Six campaign steps from funding through submission, review, owner approval, settlement and withdrawal](docs/diagrams/campaign-workflow.png)

[Quick start](#quick-start) · [Campaign walkthrough](#campaign-walkthrough) · [Escrow accounting](#escrow-accounting) · [Architecture](#architecture) · [Instruction reference](#instruction-reference) · [Testing](#testing) · [Deployment](#deployment)

## Quick start

Use Node.js 22.13 or newer and npm. From the repository root, run

```sh
cd web
npm ci
npm run dev
```

Open the URL printed by the development server. The homepage includes a budget calculator and screenshots of the organization, trainer and reviewer workspaces. Both are available without a wallet.

For a complete local run, follow the [Worker, D1 and Surfpool setup](docs/testing.md#test-the-worker-end-to-end). It exercises sign-in, funding, review, settlement and export with a local database and an offline Solana ledger.

## Campaign walkthrough

The [demo campaign](web/cli/seed-workflow.ts) asks trainers to classify the sentiment of ten short reviews. It exercises two different outcomes in the same escrow account.

| Task | Trainer's label | Review | Result |
| --- | --- | --- | --- |
| “The latte was smooth and the barista was welcoming.” | Positive. The customer praises both the drink and the service. | Two reviewers approve. | Once the approval window ends, anyone can settle the answer. It then appears in the owner's export. |
| “The service was slow, but the food was excellent.” | Mixed. Service and food receive opposing assessments. | The first two reviewers disagree. A third approves. | The owner vetoes the answer because the task needs separate ratings. The full task budget becomes withdrawable. |

### 1. Import and fund

The owner uploads CSV with one `prompt` column or JSONL with a `prompt` string on each line. The web app accepts **1–200 prompts** per campaign, up to **2,000 characters** each. Input order determines the zero-based task index. Validation errors identify the source line so the owner can fix the file before funding.

```csv
prompt
"Classify the sentiment and explain why. The latte was smooth and the barista was welcoming."
"Classify the sentiment and explain why. The service was slow, but the food was excellent."
```

The owner selects a classic SPL token mint with no freeze authority and sets the trainer reward. The app quotes the entire deposit in token base units. When the owner signs, the program creates the campaign and transfers the budget into its escrow in one transaction. The owner then approves trainers for that campaign.

### 2. Submit and review

An approved trainer submits a label and rationale. Each task has a single submission address, so a second trainer cannot overwrite the answer. An approved reviewer records an approve or reject vote, a rating from 1 to 5 and a note. The program excludes the campaign owner and the submitting trainer from voting on that answer.

**Two matching votes decide the verdict.** A split leaves the answer open for a third reviewer. The rating provides feedback. Only the approve or reject vote counts toward the verdict.

| Current state | What can happen next | Effect on the budget |
| --- | --- | --- |
| `AwaitingReview` | Two approvals, two rejections, or expiry after 72 hours without a verdict | The full task price stays reserved until a decision or expiry. |
| `Accepted` | The owner can veto before the approval deadline. Any wallet can settle at or after it. | The program releases the unused reviewer allocation and any rounding remainder. |
| `RejectedByReviewers`, `RejectedByOrganization` or `Expired` | Final state | The owner recovers the full task price. No participant earns a fee. |
| `Settled` | Each approving reviewer can claim once. The owner can export the answer. | The trainer, treasury and buyback destination have been paid. Unclaimed reviewer fees stay reserved. |

### 3. Resolve the two deadlines

The **review deadline** starts at submission. Voting closes exactly 72 hours later. If the votes still lack a majority, any wallet can call `expire_submission` to release the budget. This also works after campaign closure.

The **approval window** starts when the second approval arrives. Its duration comes from the protocol configuration. The demo uses 72 hours. The owner may veto with a reason while the window is open. At the deadline, the program stops accepting vetoes and allows settlement. A wallet must submit the settlement transaction to move the tokens.

![Before the approval deadline the owner can reject. At the deadline settlement becomes available and rejection closes.](docs/diagrams/approval-window.png)

### 4. Export settled labels

The owner can download the dataset from the workspace or request it with an authenticated session.

```http
GET /api/vault?campaign=<campaign-address>&export=jsonl
```

Each line is a JSON object. The example uses placeholders for the two account addresses and the fingerprint.

```json
{"campaign":"<campaign-address>","taskIndex":0,"prompt":"Classify the sentiment and explain why. The latte was smooth and the barista was welcoming.","submission":"<submission-address>","answerFingerprint":"<64-hex-characters>","answer":"Positive. The customer praises both the drink and the service."}
```

The API checks the trainer, task index and salted answer fingerprint against the finalized submission. It skips any answer with missing or inconsistent content. Compare `X-LabelVault-Settled-Count` with `X-LabelVault-Exported-Count` to catch gaps. The [export verifier](web/cli/finish-plan.ts) checks addresses, fingerprints, duplicate rows and missing tasks against the ledger and the demo's saved answers.

## Escrow accounting

**A 1-token trainer reward requires a 2.5-token deposit per task** under the demo configuration. The trainer receives 40% of the task price. The program reserves 30% for review, 15% for the treasury and 15% for the buyback destination. The example uses a six-decimal test mint, so one token equals 1,000,000 base units.

![A 2,500,000-unit task reserves 1,000,000 for the trainer, three reviewer slots of 250,000 and two protocol shares of 375,000](docs/diagrams/task-price.png)

The reviewer reserve covers three possible votes. Exactly two approvals win an accepted verdict. Each approving reviewer can claim one fee after settlement, including when the vote went to a tiebreak. The unused third fee returns to the owner.

| Destination for one settled task | Tokens | When funds move |
| --- | ---: | --- |
| Trainer | 1.000 | Settlement |
| Two approving reviewers | 0.500 | Two separate claims of 0.250 |
| Treasury | 0.375 | Settlement |
| Buyback wallet | 0.375 | Settlement transfers tokens to the configured wallet |
| Campaign owner | 0.250 | Withdrawal of the released balance |
| **Total** | **2.500** | |

In the ten-task example, the owner deposits **25 tokens**. One settled task pays out **2.25** including both claims. The owner can withdraw **22.75** after closure, made up of 20 for eight unsubmitted tasks, 2.5 for the vetoed task and 0.25 left over from the settled task. With both fees claimed and no extra deposits, escrow ends at **zero**.

<details>
<summary>How the program rounds prices and protects outstanding payments</summary>

All calculations use integers in the mint's smallest unit. One basis point is 1/10,000 of the total. The program rounds the task price up and individual shares down. The [web quote](web/shared/funding.ts) uses the same arithmetic as [campaign creation](programs/labelvault/src/lib.rs).

```text
task price     = ceil(trainer reward × 10,000 / trainer bps)
deposit        = task price × task count
reviewer fee   = floor(floor(task price × reviewer bps / 10,000) / 3)
treasury share = floor(task price × treasury bps / 10,000)
buyback share  = floor(task price × buyback bps / 10,000)
```

![Escrow covers open tasks, pending reviews, accepted payouts, reviewer fees and released funds. Direct transfers create surplus.](docs/diagrams/escrow-balance.png)

**Released** means the program has credited the owner's withdrawable balance. Tokens stay in escrow until withdrawal. Closing a campaign releases only the unsubmitted tasks. Existing submissions can still be reviewed, vetoed, expired or settled, and earned fees remain claimable. An unsolicited transfer increases the token balance without increasing the owner's withdrawal allowance.

</details>

## Architecture

The web app sends the trainer's answer to `/api/vault`, which saves a draft in Cloudflare D1 and builds an unsigned transaction. The trainer's wallet signs and sends the transaction to Solana, where the Anchor program records the answer fingerprint and starts the review deadline.

![The web app exchanges drafts with the API and requests signatures from the wallet. The wallet sends transactions to the Anchor program, which controls SPL escrow. The API reads finalized state over Solana RPC before publishing text in D1.](docs/diagrams/architecture.png)

The dashed arrow shows how the API confirms a submission. It reads the finalized account through Solana RPC and checks the trainer and fingerprint against the draft. Once they match, the API publishes the answer for eligible reviewers.

[Open the full-size diagram](docs/diagrams/architecture.png) · [Editable Excalidraw source](docs/diagrams/architecture.excalidraw)

### On-chain accounts

A program-derived address (PDA) gives each record a predictable address. The campaign PDA controls an associated token account (ATA) for the campaign mint. The program signs transfers from that account using the campaign seeds.

| Account | PDA seeds | What it records |
| --- | --- | --- |
| `Config` | `"config"` | Admin, payout wallets, basis-point shares and approval duration |
| `ReviewerProfile` | `"reviewer", reviewer` | Protocol-wide permission to review |
| `Campaign` | `"campaign", owner, campaign_id` | Mint, reward, price, shares, task counts, status and released balance |
| `TrainerAccess` | `"trainer", campaign, trainer` | Permission to submit to one campaign |
| `Submission` | `"submission", campaign, task_index` | Trainer, answer fingerprint, vote counts, status, active deadline and veto fingerprint |
| `Review` | `"review", submission, reviewer` | Vote, rating, note fingerprint and fee claim flag |

The campaign ID is a little-endian `u64`. The task index is a little-endian `u32`. The review address includes the reviewer wallet, which enforces one vote per wallet per submission.

![The campaign PDA controls escrow. Settlement pays three recipients atomically, while reviewers and the owner withdraw through separate instructions.](docs/diagrams/token-transfers.png)

### Off-chain content and recovery

- **Sign-in.** The wallet signs a single-use challenge that expires in five minutes. The API creates an eight-hour HTTP-only session. Sign-in requires no token transfer.
- **Publication.** D1 stores prompts, answers, review notes and veto reasons. The API fingerprints answer, review and veto drafts with SHA-256 over a version prefix, random salt and serialized payload. After finality, it checks the corresponding on-chain record before publishing.
- **Visibility.** The trainer and an eligible reviewer can read the full answer. During the approval window the owner sees up to one third of it, capped at 180 characters. Settlement unlocks the full text for the owner.
- **Recovery.** If the transaction finalizes while publication is interrupted, retry publication using the saved draft. The [demo workflow](web/cli/seed-workflow.ts) saves the campaign ID and fingerprints before signing and checks the ledger before retrying a deposit.

The exported fingerprint can be compared directly with the submission account. Recomputing it also requires the salt and serialized draft held by the API. The original prompt text lives in D1, so restoring the dataset depends on that storage.

## Instruction reference

The sequence below follows Revision 2's successful path. In the current program, the upgrade authority initializes the configuration and the owner must grant trainer access before the first answer. The instruction numbers in the diagrams refer to the ten original operations.

![Sequence from initialization and funding through two approvals, settlement, reviewer claims, closure and withdrawal](docs/diagrams/settlement-sequence.png)

The [Anchor program](programs/labelvault/src/lib.rs) implements 15 instructions. The five additions cover trainer access, reviewer revocation, configuration rotation and expiry.

| Reference | Instruction | Required signer | Effect |
| --- | --- | --- | --- |
| IX-01 | `initialize_config` | Program upgrade authority | Create the protocol configuration once. Shares must total 10,000 basis points and the trainer share must be positive. |
| IX-02 | `approve_reviewer` | Admin | Register a reviewer wallet. |
| IX-03 | `create_campaign` | Owner | Validate the mint, calculate the deposit and fund escrow. |
| IX-04 | `submit_answer` | Approved trainer | Record the task's first answer fingerprint and start the review deadline. |
| IX-05 | `submit_review` | Approved reviewer | Record one vote and resolve a majority. |
| IX-06 | `reject_submission` | Owner | Veto an accepted answer during the approval window and record a reason fingerprint. |
| IX-07 | `settle_submission` | Any wallet | Transfer all three settlement payouts atomically after the window ends. |
| IX-08 | `claim_review_fee` | Approving reviewer | Claim the reviewer's fee once the answer has settled. |
| IX-09 | `close_campaign` | Owner | Stop new submissions and release the unsubmitted budget. |
| IX-10 | `withdraw_released` | Owner | Transfer the current released balance and reset it to zero. |
| Added | `approve_trainer` | Owner | Grant a trainer access to one open campaign. |
| Added | `revoke_trainer` | Owner | Remove access for future submissions. |
| Added | `revoke_reviewer` | Admin | Remove future voting access while preserving prior votes and earned fees. |
| Added | `rotate_config` | Current and incoming admins | Change the admin and payout destinations. Shares and approval duration stay fixed. |
| Added | `expire_submission` | Any wallet | Release the full task price when the review deadline passes without a verdict. |

## Testing

### Test results

The December 14, 2026 [Devnet upgrade](https://explorer.solana.com/tx/2duNbhs6obtQZTXBcJ3xXvJbf6NgzVAdW2P6ZzP3m9K5F97tn8834NFtqxkdoHTApH2y58RZE8hEd7Z98fXBzYny?cluster=devnet) finalized at slot `532934926`. On December 16, **38 backend tests** and **4 read-only Devnet release tests** passed. The live checks verify the program and authority, finalized upgrade receipt, hash of the 416,560-byte SBPFv3 executable and zero-filled remaining capacity.

![Four passing read-only Devnet release tests for the LabelVault program](docs/devnet-release.png)

The [offline rehearsal](web/cli/rehearse.ts) covers the full payout and refund cycle. The hosted Devnet campaign still needs separate settlement receipts and export evidence.

### Reproduce the checks

Run these commands from the repository root. The Devnet tests use public account data and transaction history and require no wallet.

```sh
cd web
npm ci
npm run check
npm run test:backend
npm run test:devnet:release
```

If the RPC provider lacks transaction history, set `LABELVAULT_DEVNET_RPC` to a Devnet endpoint that supports it. The [release test source](web/cli/devnet-release.test.ts) pins the expected upgrade receipt and executable hash.

<details>
<summary>Run the offline campaign and 72 randomized accounting actions</summary>

Install Rust, Solana SBF build tools and Surfpool. In a terminal at the repository root, build the locked release and start a fresh ledger.

```sh
NO_DNA=1 cargo build-sbf --arch v3 --tools-version v1.57 -- --locked
NO_DNA=1 surfpool start --offline --no-deploy --airdrop-amount 0 --ci --port 18899 --ws-port 18900
```

In a second terminal at the repository root, run

```sh
cd web
npm ci
npm run demo
```

![Random actions exercise four invariants covering escrow solvency, the task budget, single payment and trainer eligibility](docs/diagrams/accounting-tests.png)

The rehearsal checks that escrow covers all obligations, payments plus releases stay within each task's price, each share is paid at most once, and only eligible answers earn trainer rewards. Set `LABELVAULT_FUZZ_SEED` to replay a sequence. Use a fresh validator for the [security regressions](docs/testing.md#fyeo-security-regressions) and another for the [full API integration test](docs/testing.md#test-the-worker-end-to-end).

</details>

## Deployment

| Host | Database access | Verification |
| --- | --- | --- |
| [Vercel](web/DEPLOY-VERCEL.md) | Next.js runs from `web/` and accesses D1 through Cloudflare's server-side API. | `npm run check:vercel` |
| [Cloudflare Workers](web/DEPLOY-CLOUDFLARE.md) | The Worker uses its native `DB` binding. | `npm run check:deploy` with `LABELVAULT_SITE` set |

Both hosts use the [D1 migrations](web/drizzle/), a dedicated Devnet RPC and the configured demo mint. The live checks use a temporary wallet to test sign-in, replay protection, an authenticated RPC read and sign-out. The [hosted campaign guide](docs/testing.md#run-the-hosted-devnet-demo) covers the two transaction sessions and the intervening approval window.

The [FYEO remediation record](docs/security-remediation.md) maps 18 findings to code changes and regression tests. It also documents the release hashes, access controls, storage limits and upgrade procedure. A follow-up vendor scan remains unverified.

## Repository guide

| Path | Contents |
| --- | --- |
| [`programs/labelvault/src/lib.rs`](programs/labelvault/src/lib.rs) | Anchor instructions, account constraints, payout logic and errors |
| [`web/app/`](web/app/) | Wallet workspace and [vault API](web/app/api/vault/route.ts) |
| [`web/shared/`](web/shared/) | Dataset parser, funding arithmetic, account readers and generated client |
| [`web/db/`](web/db/) | D1 schema and host-specific database adapters |
| [`web/cli/`](web/cli/) | Release checks, local rehearsals and resumable Devnet sessions |
| [`docs/testing.md`](docs/testing.md) | Build prerequisites, test commands and expected behavior |

The architecture diagram illustrates the current implementation. The other seven diagrams come from *LabelVault: Escrowed Data Labelling on Solana*, Revision 2, by Swastik Tiwari and Krishna Gupta (figures 1, 4, 6, 7, 18, 21 and 22).
