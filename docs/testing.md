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

The backend tests cover dataset import, funding arithmetic, review queues, network and identity checks, deployment configuration, settlement planning, and the Vercel API storage and wallet authentication flow. The rehearsal covers the campaign lifecycle, the approval deadline, and randomized escrow accounting. It loads the compiled program and creates a temporary local payer. Set `LABELVAULT_FUZZ_SEED` to replay a particular sequence. To use a funded test payer on an existing loopback validator, set `LABELVAULT_KEYPAIR` to its keypair file and `LABELVAULT_RPC` to that validator's URL.

## Test the Worker end to end

Start with a fresh offline validator using the same command above. The program rehearsal and Worker test each initialize their own protocol config. From `web/`, build and serve the Worker with a fresh D1 database:

```sh
npm run build
labelvault_d1_dir=$(mktemp -d)
for migration in drizzle/0000_sour_eternals.sql drizzle/0001_special_ulik.sql drizzle/0002_security_limits.sql; do
  node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js \
    d1 execute DB --local --config dist/server/wrangler.json \
    --persist-to "$labelvault_d1_dir" --file "$migration" || break
done

node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js \
  dev --local --config dist/server/wrangler.json --persist-to "$labelvault_d1_dir" \
  --ip 127.0.0.1 --port 18777 --inspector-port 0 --var SOLANA_RPC_URL:http://127.0.0.1:18899
```

Run `npm run check:site` from `web/` in another terminal. The check covers wallet authentication, CSV and JSONL import, retrying an interrupted funding flow, tiebreaks, owner rejection, settlement, reviewer claims, withdrawal, and JSONL export. It writes a summary to `.demo/local-site.json` at the repository root. `LABELVAULT_SITE` and `LABELVAULT_RPC` override the two loopback URLs. `LABELVAULT_DEMO_STATE` overrides the summary path.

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

## Run the hosted devnet demo

Follow the [Vercel deployment guide](../web/DEPLOY-VERCEL.md) or the [Cloudflare runbook](../web/DEPLOY-CLOUDFLARE.md) to configure storage and the RPC secret and run the live deployment check. Confirm protocol settings before initializing the program. Run `npm run seed:devnet` from `web/` with the approved payer, identity directory, and site URL. After the recorded acceptance deadline, run `npm run finish:devnet` with the same settings and state file. The scripts record transaction signatures, payouts, escrow balances, and the settled-label export.

## FYEO security regressions

Use a fresh offline validator for each program suite. After changing instructions, regenerate the IDL and run `npm run generate:client` from `web/`. Rebuild the SBPFv3 executable as shown above before running regressions. The loader rejected the earlier SBPFv0 target during Devnet upgrade simulation.

```sh
NO_DNA=1 surfpool start --offline --no-deploy --airdrop-amount 0 --ci --no-studio --port 18929 --ws-port 18930
```

From `web/` in another terminal, run `LABELVAULT_RPC=http://127.0.0.1:18929 npm run test:security`. The suite tests initialization takeover, freezable mints, trainer approval, owner self-review, reviewer fee farming, deadline refunds, revocation, key rotation and payout accounting. It refuses non-loopback RPCs and sends no Devnet transactions.

`npm run test:backend` also checks atomic draft and rate quotas, storage byte limits, expired-draft cleanup, wallet replay protection and streamed request-size limits using temporary in-memory SQLite storage. These local results do not replace a new FYEO scan or hosted Devnet verification.
