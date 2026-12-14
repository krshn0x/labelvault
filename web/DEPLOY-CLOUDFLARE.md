# Deploy the LabelVault devnet demo to Cloudflare Workers

This runbook deploys the existing app and API as the Worker `labelvault-devnet`, backed by a D1 database also named `labelvault-devnet`. Run every command from `web/`. The commands that create a resource, change the remote database, or deploy are marked **[approval]**.

| Setting | Where | Kind | Value |
| --- | --- | --- | --- |
| `DB` | Worker binding | D1 | Database `labelvault-devnet`; the ID comes from `LABELVAULT_D1_DATABASE_ID` at build time |
| `LABELVAULT_MINT` | Worker var (public) | Plain text | Mint address from `npm run identities:devnet` |
| `SOLANA_RPC_URL` | Worker **secret** | Encrypted | A dedicated Solana devnet RPC URL, including its key |

`SOLANA_RPC_URL` is never written to `vite.config.ts`, `dist/server/wrangler.json`, a `.env` file or the repository. The public endpoint `api.devnet.solana.com` blocks Worker traffic ("Your IP or provider is blocked from this endpoint"), so a dedicated provider is required. Without the secret the API fails closed with HTTP 503 and does not fall back to another network.

The security update requires the reviewed program build and migration `0002_security_limits.sql`. Read the [remediation and rollout notes](../docs/security-remediation.md) before updating a live deployment.

## 0. Prerequisites (no Cloudflare access needed)

For the existing demo, use the original protected identity directory on the machine that holds it. Generating identities on another machine will produce a different mint and different role wallets. Never put keypairs into Git or host settings.

For a fresh demo only, create the identities offline.

```sh
LABELVAULT_IDENTITY_DIR=~/.config/labelvault/devnet npm run identities:devnet
```

The command works offline. It creates any missing keypair in a private directory outside the repository (directory `0700`, files `0600`), never overwrites an existing file, and prints public addresses only. Rerunning it is safe. Back up the directory: reviewer fees and payout funds cannot be recovered without it.

| Identity | File | Role | Public address (devnet demo) |
| --- | --- | --- | --- |
| Trainer | `trainer.json` | Submits answers; receives the trainer reward | `3fs61ctVqLCoA8uSqrtyTdWGNV38BbLT1X8K1SzyCv3t` |
| Reviewer 1 | `reviewer-1.json` | Approved reviewer; claims review fees | `5dzuAqpEvjphndLYo6U3NcM6or3drZgUqoxKXpmSfH9F` |
| Reviewer 2 | `reviewer-2.json` | Approved reviewer; claims review fees | `J81d87vE7ZNRt5RMYmwv9tmMQRLDP4xcYc195RGHsbaD` |
| Reviewer 3 | `reviewer-3.json` | Approved reviewer; tiebreak vote | `kF27eD8HVHCTXSVaXEobEhgtt5ARexkMVLFVAqX7fDW` |
| Mint | `mint.json` | Six-decimal test mint; `LABELVAULT_MINT` | `GJR36giGvHx5XjK5Kj3bTR7uP1KK8Hw3EtdrG79fkmtf` |
| Treasury | `treasury.json` | Candidate `LABELVAULT_TREASURY` payout wallet | `5jrnymU5omm411xjUv88R1ribR25peXzBC5ZCBES8rDo` |
| Buyback | `buyback.json` | Candidate `LABELVAULT_BUYBACK` payout wallet | `Bw5Mcme8YMPTtFtyvvS6yUdqAmxdWCjTvgC6mC7NBChV` |

None of these accounts exists on devnet yet and none is funded. The mint is created by the session-1 seed. Treasury and buyback need no SOL to receive payouts: settlement creates their token accounts and the caller pays. They only need SOL later to move those tokens. The treasury and buyback keys are never passed to the config automatically; the seed still requires `LABELVAULT_TREASURY` and `LABELVAULT_BUYBACK` explicitly, so the initial destinations can be reviewed before signing. Later rotation requires the current admin, and an admin handover also requires the new admin signature.

## 1. Sign in to Cloudflare (you)

```sh
npx wrangler login
npx wrangler whoami
```

## 2. Select the D1 database

For the existing deployment, reuse `labelvault-devnet` with ID `cef41076-2248-4b5e-88af-86bd16e41ebf`. Skip creation and continue with step 3.

### New environments only [approval]

```sh
npx wrangler d1 create labelvault-devnet
```

Copy the `database_id` it prints. If Wrangler offers to update a config file, decline: the build supplies the binding.

## 3. Build the Cloudflare profile and check it

These values target the existing demo. For a fresh environment, substitute its database ID and mint before building.

```sh
export LABELVAULT_DEPLOY=cloudflare
export LABELVAULT_D1_DATABASE_ID=cef41076-2248-4b5e-88af-86bd16e41ebf
export LABELVAULT_MINT=GJR36giGvHx5XjK5Kj3bTR7uP1KK8Hw3EtdrG79fkmtf
npm run build
LABELVAULT_IDENTITY_DIR=~/.config/labelvault/devnet npm run check:deploy
npx wrangler deploy --dry-run --config dist/server/wrangler.json
```

`check:deploy` must print `PASS built Worker config` and `PASS LABELVAULT_MINT matches identity mint.json`. The dry run must list exactly `env.DB (labelvault-devnet)` and `env.LABELVAULT_MINT`. Without `LABELVAULT_DEPLOY=cloudflare` the build keeps the local placeholder database and is not deployable.

## 4. Apply the D1 migrations [approval]

Check the account and database ID before access. On the existing database, expect only `0002_security_limits.sql` pending if the first two migrations are recorded. If no migrations are pending, verify the schema and skip the apply command. If the history differs, reconcile it before proceeding.

```sh
npx wrangler d1 migrations list DB --remote --config dist/server/wrangler.json
```

Before applying a pending migration, export a private backup outside the repository. Confirm that the export succeeded and contains the expected tables.

```sh
umask 077
backup_dir=$(mktemp -d "$HOME/labelvault-backup.XXXXXXXX")
npx wrangler d1 export labelvault-devnet --remote --config dist/server/wrangler.json --output="$backup_dir/pre-upgrade.sql"
```

After confirming the backup and receiving approval, apply the pending migration.

```sh
npx wrangler d1 migrations apply DB --remote --config dist/server/wrangler.json
npx wrangler d1 migrations list DB --remote --config dist/server/wrangler.json
npx wrangler d1 execute DB --remote --config dist/server/wrangler.json --command="PRAGMA integrity_check"
npx wrangler d1 execute DB --remote --config dist/server/wrangler.json --command="SELECT count(*) FROM api_rate_limits"
```

For a fresh database, the first listing must show `0000_sour_eternals.sql`, `0001_special_ulik.sql` and `0002_security_limits.sql` as pending on the new, empty database. The last listing must report no migrations to apply. Wrangler records applied files in the `d1_migrations` table, so a rerun never replays them.

## 5. Deploy the Worker [approval]

```sh
npx wrangler deploy --config dist/server/wrangler.json
```

Note the `https://labelvault-devnet.<subdomain>.workers.dev` URL. Until step 6 the API answers 503 for signed-in requests, by design.

## 6. Set the RPC secret (you)

```sh
npx wrangler secret put SOLANA_RPC_URL --name labelvault-devnet
```

Paste the dedicated devnet RPC URL at the hidden prompt. Do not pass it as an argument, in a file inside the repository, or in chat. Setting a secret deploys a new version immediately. Confirm the name without showing the value:

```sh
npx wrangler secret list --name labelvault-devnet
```

## 7. Verify the deployment

```sh
LABELVAULT_SITE="https://labelvault-devnet.your-subdomain.workers.dev" \
  LABELVAULT_IDENTITY_DIR=~/.config/labelvault/devnet npm run check:deploy
```

Every line must be `PASS`:

| Check | Proves |
| --- | --- |
| built Worker config | Name, D1 binding and ID, migrations directory, a single public var, no credential in config |
| deployed program | The API serves program `5Gcnhh9acVyx2QTG9gtdG1gr4pLJhfTk7RR1wihH6cYn` |
| deployed LABELVAULT_MINT matches expected mint | The UI default and the CLI use the same mint |
| wallet sign-in, replay protection and D1 | Sign-In-with-Solana, the `__Host-` session cookie, and the migrated tables all work (a throwaway in-memory wallet signs a message only) |
| Authenticated API RPC read succeeds | The Worker can read devnet using its configured RPC binding. Confirm the secret name independently with Wrangler. |
| protocol config | Reports `not initialized yet` until the approved initialization runs |

If the RPC check fails, run `npx wrangler tail labelvault-devnet` in another terminal and repeat the check. The log line `Solana RPC network mismatch` means the URL is not devnet. `Vault read failed … 8100002` (an HTTP error) usually means a wrong key or a provider that blocks Workers. The secret's value never appears in either message.

Then open the site in a browser with a wallet set to devnet. The header shows "Solana devnet" and the footer shows the program and demo mint. Watch CPU time in the Workers dashboard: the free plan allows 10 ms of CPU per request; move to the paid plan if requests exceed it.

## Updating

Rebuild with the same three variables and run `npx wrangler deploy --config dist/server/wrangler.json` [approval]. Secrets persist across deploys; vars are replaced by the config. A new migration needs its own reviewed `migrations apply --remote` [approval].

## Before initializing the protocol (manual confirmation)

Cloudflare deployment and on-chain initialization are separate steps. `initialize_config` requires the deployed program’s current upgrade authority as signer. Admin and payout wallets can later be rotated with `rotate_config`, which requires both the current and new admins to sign. Shares and approval window remain fixed. Confirm each item below before approving the session-1 seed.

| Item | Current value | What to confirm |
| --- | --- | --- |
| Initial admin and campaign owner | The seed payer must be the current upgrade authority | The previously proposed wallet `HvG242XHR2QFBai1vwJDPBNuW64ssp43LhFJgV9dn5pg` differs from the observed authority. A later handover requires both admin signatures. |
| Program upgrade authority | `DsDDDEA5Q9mnJSj2HB51Pc1UCEDrmGGbCc2CdaQYJmmJ` observed on 14 December 2026 | Repeat the [Devnet release check](../docs/testing.md#check-the-devnet-release) and verify the deployed binary matches the approved build. |
| Treasury | Generated `5jrnymU5omm411xjUv88R1ribR25peXzBC5ZCBES8rDo`, or a wallet of your choice | The exact address to pass as `LABELVAULT_TREASURY` |
| Buyback | Generated `Bw5Mcme8YMPTtFtyvvS6yUdqAmxdWCjTvgC6mC7NBChV`, or a wallet of your choice | The exact address to pass as `LABELVAULT_BUYBACK` |
| Config account | `7AyBzaYkXh27X4NmJBnDENBpiw8TfrgVFPvwJAGsopoD` must not exist | `solana account 7AyBzaYkXh27X4NmJBnDENBpiw8TfrgVFPvwJAGsopoD --url devnet` reports `AccountNotFound` immediately before initializing |

After initialization, check that the on-chain admin, treasury and buyback equal the values above. If the configuration belongs to another admin, resolve control before continuing.

## Recover an interrupted demo

Rerun `npm run seed:devnet` with the original identity directory, payer, site, and demo state file. Session 1 saves the campaign ID before setup and each hosted draft before its transaction. It checks existing campaign, submission, and review accounts and retries outstanding publication. Keep the original state file until the demo finishes. A partial state file from an older release can lack the campaign ID. Reconcile its transaction history before funding another campaign.

The hosted demo imports a CSV, sends one answer through two approvals and sends a second through a split vote, a third review, and owner rejection. After the accepted answer's approval window, run `npm run finish:devnet` with the same settings. The CLI verifies Worker-built transaction instructions against the local program client before signing.
