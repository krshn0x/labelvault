# Testing LabelVault

## Requirements

- Node.js 22.13 or newer and npm
- Rust with the Solana SBF build tools. The Devnet release used Solana CLI 4.3.1, cargo-build-sbf 4.4.0 and platform-tools v1.57. See the [SBPFv3 migration guide](https://github.com/anza-xyz/cargo-build-sbf/blob/master/README.md).
- Surfpool for the local ledger and integration checks

## Build the program and start an offline validator

From the repository root, run:

```sh
NO_DNA=1 cargo build-sbf --arch v3 --tools-version v1.57 -- --locked
NO_DNA=1 surfpool start --offline --no-deploy --airdrop-amount 0 --ci --port 18899 --ws-port 18900
```

Keep the validator running. From `web/` in a second terminal, run:

```sh
npm ci
npm run check
npm run test:backend
npm run demo
```

The tests cover dataset import, funding arithmetic, review queues, network and identity checks, settlement planning, release integrity, and the browser demo state machine. The rehearsal exercises real program instructions on the local validator.

## Test the browser workflow demo

From `web/`, run `npm run dev`, then open the sample campaign. Submit an answer as Trainer, cast two independent Reviewer approvals, switch to Organization, advance the simulated 72-hour window, settle and export JSONL. Test split votes, a third reviewer, owner rejection, reviewer fee claims and reset. No wallet or RPC is required. Connect Phantom optionally to check wallet discovery.

The web demo runs independently from the on-chain rehearsal.

## Check the Devnet release

From `web/`, run the following against the public Devnet RPC. These checks require no signing keys, local program build or validator.

```sh
npm ci
npm run test:devnet:release
```

The tests verify the finalized December 14 upgrade, canonical loader accounts, authority, SBPFv3 executable and remaining capacity against the [recorded release](security-remediation.md#devnet-snapshot-on-14-december-2026). They pin the receipt and artifact for this release. Refresh those expectations after an approved upgrade. If the RPC lacks transaction history, set `LABELVAULT_DEVNET_RPC` to a Devnet RPC with history access.

To compare a local build too, build the program with the locked dependencies as shown above. From `web/`, run the preflight with the expected public authority.

```sh
LABELVAULT_UPGRADE_AUTHORITY=DsDDDEA5Q9mnJSj2HB51Pc1UCEDrmGGbCc2CdaQYJmmJ npm run check:upgrade
```

The check verifies the Devnet genesis hash, loader, ProgramData address, authority and executable bytes. It accepts zero padding at the end of an uploaded binary. If the builds differ, the check stops on existing program accounts so an operator can review legacy obligations. For an empty deployment it estimates rent from the RPC, checks the payer balance and simulates creating and initializing the upload buffer without signatures. Fees are additional. This simulation covers only buffer setup.

Repeat the check immediately before an approved upgrade and after finalization. Wait for the live program to match the reviewed build before running the hosted demo. Both demo commands compare Devnet against `target/deploy/labelvault.so` before loading any signing keys. Keep the exact release artifact for both sessions.

## Run the direct Devnet program demo

The [Vercel deployment](../web/DEPLOY-VERCEL.md) illustrates the workflow in the browser. The direct Devnet scripts remain available for real transactions. Confirm protocol settings and the owner-approved payer and identities before initialization. Run `npm run seed:devnet` with the approved payer and identity directory. After the acceptance deadline, run `npm run finish:devnet` with the same identity directory and state file. The scripts record transaction signatures and escrow balances.

## FYEO security regressions

Use a fresh offline validator for each program suite. After changing instructions, regenerate the IDL and run `npm run generate:client` from `web/`. Rebuild the SBPFv3 executable as shown above before running regressions. The loader rejected the earlier SBPFv0 target during Devnet upgrade simulation.

```sh
NO_DNA=1 surfpool start --offline --no-deploy --airdrop-amount 0 --ci --no-studio --port 18929 --ws-port 18930
```

From `web/` in another terminal, run `LABELVAULT_RPC=http://127.0.0.1:18929 npm run test:security`. The suite tests initialization takeover, freezable mints, trainer approval, owner self-review, reviewer fee farming, deadline refunds, revocation, key rotation and payout accounting. It refuses non-loopback RPCs and sends no Devnet transactions.

`npm run test:backend` checks the local demonstration and shared protocol helpers. Historical API security tests are preserved in the previous integrated release. These local results do not replace a new FYEO scan or Devnet verification.
