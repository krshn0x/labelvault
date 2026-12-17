# LabelVault web demo

A self-contained Next.js illustration of the LabelVault campaign workflow. It includes optional Phantom wallet connection, dataset import, simulated funding, independent reviews, owner veto, settlement and JSONL export.

```sh
npm ci
npm run dev
npm run test:backend
npm run build
```

The workspace uses local browser storage and simulated TEST tokens. The real Solana program lives in `../programs/labelvault`. See [deployment](DEPLOY-VERCEL.md) and [program testing](../docs/testing.md).
