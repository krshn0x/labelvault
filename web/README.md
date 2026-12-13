# LabelVault web app

The web app offers a wallet-free walkthrough and a Solana wallet workspace for funding campaigns, submitting labels, and reviewing answers. The Cloudflare Worker serves the app and its API. D1 holds wallet sessions and content. The Solana program holds funds and records payouts and content fingerprints.

## Run locally

From this directory, install the locked dependencies and start the development server.

```sh
npm ci
npm run dev
```

Use the URL printed by the server. Follow the [local Worker setup](../docs/testing.md#test-the-worker-end-to-end) to try wallet sign-in and the full campaign workflow against an offline validator and D1. Follow the [Cloudflare runbook](DEPLOY-CLOUDFLARE.md) for the hosted devnet build.

## Source layout

| Path | Contents |
| --- | --- |
| `app/` | Pages, application layout, and the `/api/vault` endpoint |
| `components/labelvault/` | Homepage, campaign form, and shared UI types |
| `shared/` | Funding, validation, network checks, and the generated Solana client |
| `db/` and `drizzle/` | D1 schema and migrations |
| `cli/` | Tests, deployment verification, rehearsal, and devnet scripts |
| `worker/` | Cloudflare Worker entry point |

## Dataset import and settled-label export

- A campaign accepts a list of `prompts` or a `dataset` containing `format` and `text`. CSV uses a `prompt` column. JSONL uses a `prompt` field in each row. Campaigns support up to 200 prompts with up to 2,000 characters each. The input order determines the zero-based task indices. Invalid records return HTTP 422 with line numbers and messages in `issues`.
- `POST /api/vault` with `op: "previewCampaign"` validates the dataset and returns the task count, mint decimals, and funding amounts in token base units. `op: "stage"` prepares the campaign draft and returns its funding quote. The owner reviews the quote before signing the funding transaction.
- `GET /api/vault?campaign=<address>` includes campaign progress from finalized accounts. The owner can download settled answers at `GET /api/vault?campaign=<address>&export=jsonl`. Each row contains the task index, prompt, answer, fingerprint, and submission address. Compare `X-LabelVault-Settled-Count` with `X-LabelVault-Exported-Count` to identify any settled answers whose content still needs to be published.
