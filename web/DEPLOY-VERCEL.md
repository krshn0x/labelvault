# Deploy the campaign workspace

1. Import the repository into Vercel with root directory `web`.
2. Use the Next.js framework and the build settings in `vercel.json` (`npm ci` and `npm run build:vercel`).
3. Verify the landing page opens `/wallet`. Legacy links using `?view=`, `?campaign=` or `/devnet` redirect to this workspace.
4. Connect Phantom with Devnet enabled. Check the wallet address and permissions. Preview the next action and cancel before signing if you only intend to check the deployment.

The browser uses the public Solana Devnet RPC. No hosted database, private key or server environment variable is needed. Each signer needs Devnet SOL for fees and rent. The owner funds campaigns from Devnet SOL. The deposit is wrapped automatically for SPL escrow. Read [the wallet guide](WALLET-WORKSPACE.md) before approving setup or campaign funding.
