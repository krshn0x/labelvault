# Deploy the LabelVault devnet demo to Cloudflare Workers

This runbook deploys the existing app and API as the Worker `labelvault-devnet`, backed by a D1 database also named `labelvault-devnet`. Run every command from `web/`. The commands that create a resource, change the remote database, or deploy are marked **[approval]**.

| Setting | Where | Kind | Value |
| --- | --- | --- | --- |
| `DB` | Worker binding | D1 | Database `labelvault-devnet`; the ID comes from `LABELVAULT_D1_DATABASE_ID` at build time |
| `LABELVAULT_MINT` | Worker var (public) | Plain text | Mint address from `npm run identities:devnet` |
| `SOLANA_RPC_URL` | Worker **secret** | Encrypted | A dedicated Solana devnet RPC URL, including its key |

`SOLANA_RPC_URL` is never written to `vite.config.ts`, `dist/server/wrangler.json`, a `.env` file or the repository. The public endpoint `api.devnet.solana.com` blocks Worker traffic ("Your IP or provider is blocked from this endpoint"), so a dedicated provider is required. Without the secret the API fails closed with HTTP 503 and does not fall back to another network.

## 0. Prerequisites (no Cloudflare access needed)

```sh
LABELVAULT_IDENTITY_DIR=~/.config/labelvault/devnet npm run identities:devnet
```

Copy the `mint` address it prints, and back up that directory. The mint does not need to exist on chain before the deploy: the demo's session-1 seed creates it later.

## 1. Sign in to Cloudflare (you)

```sh
npx wrangler login
npx wrangler whoami
```

## 2. Create the D1 database [approval]

```sh
npx wrangler d1 create labelvault-devnet
```

Copy the `database_id` it prints. If Wrangler offers to update a config file, decline: the build supplies the binding.

## 3. Build the Cloudflare profile and check it

```sh
export LABELVAULT_DEPLOY=cloudflare
export LABELVAULT_D1_DATABASE_ID=<database_id from step 2>
export LABELVAULT_MINT=<mint from step 0>
npm run build
npm run check:deploy
npx wrangler deploy --dry-run --config dist/server/wrangler.json
```

`check:deploy` must print `PASS built Worker config`. The dry run must list exactly `env.DB (labelvault-devnet)` and `env.LABELVAULT_MINT`. Without `LABELVAULT_DEPLOY=cloudflare` the build keeps the local placeholder database and is not deployable.

## 4. Apply the D1 migrations [approval]

```sh
npx wrangler d1 migrations list DB --remote --config dist/server/wrangler.json
npx wrangler d1 migrations apply DB --remote --config dist/server/wrangler.json
npx wrangler d1 migrations list DB --remote --config dist/server/wrangler.json
```

The first listing must show exactly `0000_sour_eternals.sql` and `0001_special_ulik.sql` as pending on the new, empty database. The last listing must report no migrations to apply. Wrangler records applied files in the `d1_migrations` table, so a rerun never replays them.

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
LABELVAULT_SITE=https://labelvault-devnet.<subdomain>.workers.dev npm run check:deploy
```

Every line must be `PASS`:

| Check | Proves |
| --- | --- |
| built Worker config | Name, D1 binding and ID, migrations directory, a single public var, no credential in config |
| deployed program | The API serves program `5Gcnhh9acVyx2QTG9gtdG1gr4pLJhfTk7RR1wihH6cYn` |
| deployed LABELVAULT_MINT matches build | The UI default and the CLI use the same mint |
| wallet sign-in and D1 | Sign-In-with-Solana, the `__Host-` session cookie, and the migrated tables all work (a throwaway in-memory wallet signs a message only) |
| SOLANA_RPC_URL secret reaches Solana devnet | The secret is set, the provider accepts Worker traffic, and its genesis hash is devnet's |
| protocol config | Reports `not initialized yet` until the approved initialization runs |

If the RPC check fails, run `npx wrangler tail labelvault-devnet` in another terminal and repeat the check. The log line `Solana RPC network mismatch` means the URL is not devnet. `Vault read failed … 8100002` (an HTTP error) usually means a wrong key or a provider that blocks Workers. The secret's value never appears in either message.

Then open the site in a browser with a wallet set to devnet. The header shows "Solana devnet" and the footer shows the program and demo mint. Watch CPU time in the Workers dashboard: the free plan allows 10 ms of CPU per request; move to the paid plan if requests exceed it.

## Updating

Rebuild with the same three variables and run `npx wrangler deploy --config dist/server/wrangler.json` [approval]. Secrets persist across deploys; vars are replaced by the config. A new migration needs its own reviewed `migrations apply --remote` [approval].
