# Deploy LabelVault to Vercel

Vercel serves the Next.js homepage and `/api/vault` together. The API talks directly to the existing Cloudflare D1 database through the [D1 raw query API](https://developers.cloudflare.com/api/d1/methods/raw/). The Worker URL and its TLS certificate are outside this request path. The Cloudflare build still uses its native D1 binding.

## Import the project

1. In [Vercel](https://vercel.com/new), import `krshn0x/labelvault` from GitHub and select `main` as the production branch.
2. Set the [Root Directory](https://vercel.com/docs/monorepos) to `web`, choose Next.js and Node.js 24.x, and leave the output directory on its default. [vercel.json](vercel.json) sets the install command to `npm ci` and the build command to `npm run build:vercel`.
3. Add the environment variables below to **Production** before deploying. Use a separate database and credentials for trusted previews, or leave previews without credentials for a homepage-only review. Keep production credentials out of pull request builds.
4. Deploy, open the production URL and run the checks below. Redeploy after changing environment variables.

| Variable | Value |
| --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | ID of the Cloudflare account that owns the database |
| `LABELVAULT_D1_DATABASE_ID` | Database ID from the existing `labelvault-devnet` D1 database |
| `CLOUDFLARE_API_TOKEN` | Sensitive. Use a dedicated token scoped to the owning account with D1 write access. It must support reads and writes. |
| `SOLANA_RPC_URL` | Sensitive. Full HTTPS endpoint for a dedicated Solana Devnet RPC provider, including its API key |
| `LABELVAULT_MINT` | Public demo mint `GJR36giGvHx5XjK5Kj3bTR7uP1KK8Hw3EtdrG79fkmtf`. Verify this against the team's mint before launch. |

Keep these settings server-side. Never use a `NEXT_PUBLIC_` prefix for secrets. No wallet keypairs, seed phrases, or program upgrade keys belong in Vercel. A D1 write token can modify database contents, so restrict access and rotate the token if exposed.

The existing database should have [migration 0000](drizzle/0000_sour_eternals.sql) , [migration 0001](drizzle/0001_special_ulik.sql) and [migration 0002](drizzle/0002_security_limits.sql). Verify its migration history before use. The Vercel build does not create databases or apply migrations. Both hosts can access the same campaigns when configured with the same database.

## Local checks

Run from `web/`. The build and tests work without production credentials. Run the Cloudflare and Next.js builds separately since they generate route types in the same directory.

```sh
npm ci
npm run test:backend
npm run check
npm run build:vercel
npm run start:vercel -- -H 127.0.0.1 -p 3000
```

Open [the homepage](http://127.0.0.1:3000) and [the public API](http://127.0.0.1:3000/api/vault). With no secrets, the homepage works and the API returns the program ID, a null wallet and an unset mint. Wallet sign-in needs D1. Authenticated campaign reads also need RPC access.

## Verify the hosted API

Run this from `web/` using the actual production origin, including HTTPS and no redirects. This check needs only the two public values shown here.

```sh
LABELVAULT_SITE=https://your-deployment.vercel.app \
LABELVAULT_MINT=GJR36giGvHx5XjK5Kj3bTR7uP1KK8Hw3EtdrG79fkmtf \
npm run check:vercel
```

The check verifies the program and mint, signs a message with a temporary wallet, checks that the signature cannot be reused, reads the on-chain configuration through the API and signs out. It creates temporary D1 records and sends no blockchain transactions. An uninitialized protocol can pass connectivity checks. Confirm the protocol status separately before the demo.

- **401 or 403** — Check deployment protection, the canonical URL and the request origin.
- **503 during sign-in** — Check the account, database ID, token permissions, D1 availability and migrations.
- **503 after sign-in** — Check the RPC provider's network and availability, then D1 access. A hosted RPC must return the Devnet genesis hash.

For the separate Worker deployment and protocol approval steps, see the [Cloudflare runbook](DEPLOY-CLOUDFLARE.md). Hosting the app never initializes the program or authorizes a Devnet transaction.

Apply the [security rollout requirements](../docs/security-remediation.md) before deploying this revision against the existing program and D1 database.
