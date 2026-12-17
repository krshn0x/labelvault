# FYEO security review remediation

This historical record refers to the original integrated application and the real Solana program. The retired hosted API and storage implementation can be inspected at [commit dfc5b59](https://github.com/krshn0x/labelvault/tree/dfc5b59). The current public web demo uses a local simulation.

The seven-page FYEO Security Code Review of commit `24bbe30`, completed December 13, 2026, reported 18 findings. This record maps every finding to the implementation and verification work. Several findings describe the same underlying issue.

The on-chain fixes are deployed to Devnet. The hosted database migration, matching app rollout and follow-up FYEO scan are pending.

| Finding | Severity | Remediation |
| --- | --- | --- |
| 01 | Medium | `CreateCampaign` rejects classic SPL mints with a freeze authority. The quote API enforces the same restriction. |
| 02 | Medium | Atomic per-author draft, row and byte quotas, global storage ceilings, rate limiting, seven-day unpublished-draft expiry and explicit deletion. |
| 03 | Medium | Review fees require a settled accepted submission. Rejection and owner veto refund the full task price. Campaign owners approve trainers before they can submit. |
| 04 | Medium | A 72-hour review deadline starts at submission. Anyone may expire unreviewed work at or after the deadline, including after campaign closure. Expiry refunds the full price exactly once. |
| 05 | Medium | Only trainers with a campaign-specific owner-approved PDA may submit. Owners can revoke trainer access. Unreviewed authorized submissions have a bounded review period. |
| 06 | Medium | `submit_review` rejects both the submission's trainer and campaign owner directly on-chain. |
| 07 | Low | Same draft storage controls as finding 02. |
| 08 | Low | Removed the unused, unauthenticated D1 example notes route and schema. |
| 09 | Low | Challenges have a per-wallet request limit, a maximum of three outstanding challenges per wallet and a global ceiling of 500 rows. |
| 10 | Low | Reviewer requests have a 500-row ceiling, seven-day retention, wallet-based cursor pagination, admin dismissal and removal of processed requests. |
| 11 | Low | Shared write and wallet rate limits, challenge/session ceilings, draft quotas, byte budgets, streamed request-size enforcement and cleanup bound API storage growth. |
| 12 | Low | Same challenge controls as finding 09. |
| 13 | Info | Same fee-farming protections as finding 03. Rejected work cannot earn review fees. |
| 14 | Info | `rotate_config` updates admin and payout destinations with signatures from both current and new admins. Reusing the current admin permits payout-only rotation. |
| 15 | Info | Removed the unused header-trusting `chatgpt-auth.ts` helper. Wallet signatures and HTTP-only sessions remain the app's authentication mechanism. |
| 16 | Info | Admin-authorized `revoke_reviewer` closes the reviewer PDA and prevents future votes. |
| 17 | Info | Initialization checks the canonical deployed program, its linked ProgramData account and the current upgrade authority's signature. |
| 18 | Info | Same on-chain reviewer revocation as finding 16. |

## Limits and retention

The API allows 600 writes per minute globally and 60 authenticated operations per wallet per minute. A wallet can request five challenges per five minutes, with at most three outstanding. Sessions are capped at 1,000. Rate-limit records expire and have a ceiling of 2,048 rows.

An author can hold 32 unpublished drafts and 512 content rows totaling at most 2 MiB. Total stored content is capped at 10,000 rows and 250 MiB. Admission checks use single SQLite conditional writes so concurrent requests cannot overrun the limits. Published content is retained. Unpublished drafts and reviewer requests expire after seven days and cleanup runs on subsequent API writes. The UI provides draft deletion, request pagination and request dismissal.

These limits bound storage and write admission. They do not establish one-wallet-per-person or guarantee availability under distributed traffic. Reviewers still provide trusted human judgments. The owner must monitor the acceptance window and veto unsuitable work. On-chain admission and fee gating prevent the reported permissionless submission and rejected-work fee extraction paths.

## Program and API changes

Existing account layouts and existing enum values retain their encoding. `Expired` is appended to submission status. A new `TrainerAccess` PDA records the campaign and trainer. The generated client includes the added instructions and the new initialization and submission accounts.

Revocation prevents future reviews or submissions. It does not erase reviews or invalidate completed work, and previously earned settlement fees remain claimable. An admin handover needs both signers, which avoids assigning the role to an inaccessible wallet. Payout destination rotation affects subsequent settlements of existing campaigns as well as new campaigns. Share percentages and approval duration remain fixed.

## Rollout requirements

1. Review the program diff and generated client together. Confirm control of the current program upgrade authority.
2. Inventory existing campaigns and outstanding reviewer fees before considering an upgrade. The former program released budgets and permitted claims under different rules. **Do not apply the new accounting rules to campaigns with legacy unsettled obligations.** Complete those obligations under the old program or use a separately deployed program and an explicit migration plan. An unchanged account encoding does not make the economics compatible.
3. Back up the existing D1 database and apply `0002_security_limits.sql` using the existing migration runner. The migration adds a rate-limit table and indexes and preserves existing content. Migration tracking must include all three SQL files.
4. Deploy the approved program build and matching app revision as a coordinated release. The app's new submission accounts require the updated program. A newly deployed program must be initialized by its upgrade authority.
5. Verify the public API, wallet authentication, campaign mint and program identity with the deployment checks. Approve trainers for new campaigns, then execute the hosted Devnet lifecycle.
6. Submit the updated revision to FYEO and record the resulting report. Local tests do not establish a clean vendor scan.

## Devnet snapshot on 14 December 2026

The [upgrade transaction](https://explorer.solana.com/tx/2duNbhs6obtQZTXBcJ3xXvJbf6NgzVAdW2P6ZzP3m9K5F97tn8834NFtqxkdoHTApH2y58RZE8hEd7Z98fXBzYny?cluster=devnet) finalized at slot `532934926`. The program ID and upgrade authority stayed the same. At finalized slot `532934915` the inventory contained zero program-owned accounts. After the upgrade, at slot `532934972`, the config was still absent, the inventory was empty and the upload buffer held zero lamports.

The first upload extended ProgramData, then the loader rejected the SBPFv0 executable during simulation. We rebuilt the same source and locked dependencies for SBPFv3, reran the offline security suite, reused the buffer and verified the full upgrade in simulation before submitting it.

| Binary | SHA-256 |
| --- | --- |
| Original Devnet payload before extension | `941a1fa30caa08b45532487497d03e265703357eac483b5d7cd4d3a3d8b3f9a7` |
| Tested SBPFv3 executable, 416,560 bytes | `74e3b22fa9a0efed5840020227362b488420f47a6b64a870ee18f5c48f32cc33` |
| Finalized payload including 80,184 zero bytes | `f947bb9e935723c24cee05ddef9879d35b9dd83f38113802b63e2dfa374285b9` |

The payer balance decreased by 0.336832200 Devnet SOL, including 0.331907200 SOL of additional program rent. The [release tests](testing.md#check-the-devnet-release) passed all four checks.

## Verification

See [the testing guide](testing.md) for reproducible commands. Verification includes the program build, backend tests, direct on-chain security regression transactions on an isolated offline Surfpool instance, the campaign rehearsal and randomized escrow accounting, both app builds and the local API lifecycle.

The security suite verifies initialization takeover refusal, freezable-mint refusal, unauthorized trainer and owner-review refusal, delayed fee eligibility, rejection refunds, expiry after closure, prevention of double refunds, reviewer revocation, admin handover and final zero escrow. API tests cover concurrent rate and draft quotas, byte ceilings, cleanup that preserves published content, streamed body limits and signed-session replay protection.

### Local verification results

- Anchor build and IDL generation passed using `NO_DNA=1 anchor build --arch v0`.
- Backend tests passed, 38 out of 38, including preservation of populated tables and publication uniqueness across migration 0002.
- The direct security regression suite passed on the SBPFv3 release build with 31 local transactions and 15 expected refusals.
- Campaign rehearsal and 72 randomized accounting actions passed.
- The Next.js production build passed the local lifecycle and sign-in checks with simulated D1 storage and offline Surfpool.
- The complete Worker/D1 API lifecycle passed, including interrupted funding recovery without a second deposit.
- TypeScript checks and lint on changed application and test files passed.
- Cloudflare Worker and Vercel production builds passed.
- Chromium checks passed across 12 viewport widths from 320 to 1440 pixels, including role navigation and wallet entry.
