# Deploy the LabelVault workflow demo

The Next.js demo is self-contained. It uses browser-local state, sample TEST balances, optional Wallet Standard connection, and the same funding and review rules as the Solana program.

1. Import the GitHub repository into Vercel and set the root directory to `web`.
2. Use the Next.js framework and the existing `vercel.json` build settings (`npm ci` and `npm run build:vercel`).
3. Deploy and open the public URL. No environment variables, database, or RPC are required for the workflow demo.

Run locally with `npm ci` and `npm run dev`. Run `npm run check`, `npm run test:backend` and `npm run build:vercel` before publishing.

Select **Open demo**, open the sample campaign, submit a label as Trainer, then approve it using Reviewers 1 and 2. Switch to Organization, advance the simulated owner deadline, settle, and download the JSONL. The reviewer wallets are simulated roles. If Phantom is installed, **Connect wallet** displays a real public Solana account address. All workflow actions are simulations and no blockchain transaction is submitted.

The Anchor program and direct ledger rehearsal are maintained separately. See [testing](../docs/testing.md) to run real program instructions on an offline validator.
