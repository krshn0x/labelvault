# LabelVault on Solana Devnet

[Open the campaign workspace](https://labelvault-five.vercel.app/wallet) or follow [the wallet guide](WALLET-WORKSPACE.md). The connected Phantom address determines access. Each transaction is simulated before explicit wallet approval. New campaigns use Devnet SOL wrapped automatically for classic SPL escrow. Existing campaigns retain their original currency.

## Development

Use Node.js 22.13 or later. From this directory run

```sh
npm ci
npm run dev
```

For verification, run `npm run check`, `npm run lint`, `npm run test:backend` and `npm run build:vercel`. The [wallet guide](WALLET-WORKSPACE.md#offline-regression-test) includes a six-wallet validator regression test. See [deployment](DEPLOY-VERCEL.md) for hosting.

Only share campaign files with the intended participants. Prompts and answers are stored in plaintext in this browser profile. The Solana program stores fingerprints, votes, permissions and escrow state.
