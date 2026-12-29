# Deploy the campaign workspace

1. Import the repository into Vercel with root directory `web`.
2. Use the Next.js framework and the build settings in `vercel.json` (`npm ci` and `npm run build:vercel`).
3. Connect Supabase to this Vercel project for production. The API reads the server-only pooled connection from `POSTGRES_URL`. For manual setup use `LABELVAULT_DATABASE_URL` or `SUPABASE_DB_URL`. Keep credentials out of client variables. Use a separate database for previews.
4. With the connection available in the environment, run `npm run migrate:workspace` from `web/` as the database owner. The idempotent migration creates seven tables under the private `labelvault` schema. The app server requires permission to access them. Deploy again after setting the variables.
5. Verify the landing page opens `/wallet`. Legacy links using `?view=`, `?campaign=` or `/devnet` redirect to this workspace.
6. Connect Phantom with Devnet enabled. Check the wallet address and permissions. Preview the next action and cancel before signing if you only intend to check the deployment.

The browser uses the public Solana Devnet RPC. An optional server-only `LABELVAULT_DEVNET_RPC` overrides the public Devnet endpoint for permission checks. Without a database the app can discover public owner and labeller records and use local files. Verify the deployed sync flow by signing in on two devices and opening the same campaign. Each signer needs Devnet SOL for fees and rent. The owner funds campaigns from Devnet SOL. The deposit is wrapped automatically for SPL escrow. Read [the wallet guide](WALLET-WORKSPACE.md) before approving setup or campaign funding.
