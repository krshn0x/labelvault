# <img src="web/public/vault.svg" width="36" alt=""> LabelVault

LabelVault helps AI teams build training datasets from human judgments. A team can ask trainers to classify customer sentiment, categorize support tickets, or compare model responses. Each campaign starts with a set of text prompts and a reward per task. The team deposits the budget into Solana escrow before trainers submit work.

Independent reviewers vote on each answer. Two matching votes decide the verdict, with a third reviewer breaking ties. After the approval window, settlement pays the trainer and makes the full answer available to the campaign owner. Each JSONL export pairs the original prompt and answer with a submission address and a fingerprint that the team can compare with the on-chain record.


**Devnet program ID** `5Gcnhh9acVyx2QTG9gtdG1gr4pLJhfTk7RR1wihH6cYn` · [Program on Solana Explorer](https://explorer.solana.com/address/5Gcnhh9acVyx2QTG9gtdG1gr4pLJhfTk7RR1wihH6cYn?cluster=devnet)

## Repository layout

| Path | Contents |
| --- | --- |
| [`programs/labelvault/`](programs/labelvault/) | Anchor program and escrow rules |
| [`web/`](web/) | Homepage, wallet workspace, Vercel and Cloudflare API, and D1 migrations |
| [`web/cli/`](web/cli/) | Local tests, deployment checks, and the devnet demo |
| [`docs/testing.md`](docs/testing.md) | Reproducible tests and hosted demo instructions |

## Architecture

```mermaid
flowchart LR
    U["Organization, trainer, or reviewer"] --> W["LabelVault web app"]
    W --> S["Wallet Standard signer"]
    S --> P["Solana devnet · Anchor program"]
    W --> A["Next.js on Vercel or Cloudflare Worker · /api/vault"]
    A --> D["D1 · sessions, prompts, answers, notes"]
    A -->|Read finalized accounts| P
    P --> E["SPL token escrow"]
```

The program stores campaign terms, submissions, reviewer votes, and content fingerprints. The API checks finalized accounts before publishing matching content from D1. The campaign owner receives an answer preview after acceptance and the complete answer after settlement. JSONL exports include the task index, prompt, answer, submission address, and fingerprint.

```mermaid
flowchart LR
    F["Fund campaign"] --> T["Submit answer"]
    T --> R{"Reviewer votes"}
    R -->|Split vote| B["Third vote"]
    B --> R
    R -->|Reject| RR["Rejected by reviewers"]
    R -->|Accept| A["Owner approval window"]
    A -->|Reject with reason| O["Rejected by owner"]
    A -->|Window expires| S["Settle trainer and protocol payouts"]
    S --> X["Export settled labels"]
```

Reviewers who approved a settled submission can claim their fees once. Reviewer rejection or an owner veto refunds the full task price and pays no review fees. Closing a campaign releases unsubmitted budgets. An unreviewed submission expires after 72 hours and anyone can release its budget with the expiry instruction.

## Program specification

| Instruction | Purpose |
| --- | --- |
| Initialize config | Only the program upgrade authority can set the initial admin, payout destinations, shares, and approval window. The demo uses 40/30/15/15 and 72 hours. |
| Approve reviewer | Let the admin register a reviewer wallet. |
| Create campaign | Lock the full budget for the selected classic SPL mint and task count. |
| Approve / revoke trainer | Campaign owners manage which trainers may submit to their campaigns. |
| Revoke reviewer | The admin removes a reviewer from future voting. |
| Rotate config | Current and new admins sign an authority handover and payout destination update. |
| Expire submission | Release the full budget for unreviewed work after the 72-hour review deadline. |
| Submit answer | Record one trainer and answer fingerprint for a task. |
| Submit review | Record a review vote, rating, and note fingerprint. Two matching votes decide the review. |
| Reject submission | Let the owner reject an accepted submission within the approval window. |
| Settle submission | Pay the trainer, treasury, and buyback wallets for an eligible acceptance. |
| Claim review fee | Pay an eligible matching reviewer once. |
| Close campaign | Stop new submissions and release funds for unsubmitted tasks. |
| Withdraw released | Let the owner withdraw released funds. |

## Run and verify

Run `npm ci` and `npm run dev` in `web/` with Node.js 22.13 or newer to preview the homepage. You can browse screenshots of the three workspaces and estimate an escrow budget without connecting a wallet.

Follow the [testing guide](docs/testing.md) for the offline program rehearsal and the Worker integration test. For the hosted app, follow the [Vercel deployment guide](web/DEPLOY-VERCEL.md) or the [Cloudflare Worker runbook](web/DEPLOY-CLOUDFLARE.md). Both use the same D1 schema and Solana program.

On Vercel, set the project root to `web/`. The Next.js API connects directly to D1, so the Worker can stay offline. Run `npm run check:vercel` with the site URL and expected mint as described in the guide to verify the deployed app.

### Devnet test evidence

The [security upgrade](https://explorer.solana.com/tx/2duNbhs6obtQZTXBcJ3xXvJbf6NgzVAdW2P6ZzP3m9K5F97tn8834NFtqxkdoHTApH2y58RZE8hEd7Z98fXBzYny?cluster=devnet) finalized at slot `532934926` on December 14, 2026. All four [read-only release tests](docs/testing.md#check-the-devnet-release) passed. They check the program identity, upgrade receipt, executable hash and padding. Run `npm run test:devnet:release` from `web/` after installing dependencies.

![Four read-only Devnet release tests passing](docs/devnet-release.png)

The hosted campaign lifecycle still requires protocol initialization and a finalized settlement run. Full lifecycle evidence is pending.

## Security review remediation

The [FYEO remediation record](docs/security-remediation.md) covers the 18 findings from the December 13 scan and the Devnet upgrade. The hosted app still needs D1 migration 0002 and the matching app release. A follow-up FYEO scan is pending.
