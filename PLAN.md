# LabelVault backend plan

The [redesigned Revision 2 specification](../Downloads/LabelVault_Specification_Revision2_redesigned.pdf) governs the build. The requirements are on pages 8–17 and the instruction cards are on pages 21–25. The `labelvault-build` workspace contains the Anchor program, generated Solana client, and D1-backed API used by the current frontend.

| Milestone | Done when |
| --- | --- |
| Escrow baseline | Verified locally. The rehearsal ran all ten instructions, checked the exact deadline, payout and refund balances, review branches, and accounting invariants REQ-58 through REQ-61 over a 72-step sequence. |
| API baseline | Verified locally with a fresh D1 database. The test funded a campaign, submitted and reviewed an answer, settled it, claimed both fees, and withdrew the remaining funds. It also checked concurrent draft retries, visibility by wallet, and review eligibility. A separate test covered the 200-task review queue. |
| Dataset import and funding | Verified locally. CSV and JSONL produced the same funding quote. Invalid rows returned line numbers and saved no draft. The test matched the quoted deposit and imported task count against finalized campaign state. |
| Campaign progress and export | Verified locally. The test followed a split review through a tiebreak and owner rejection, then settled another task. The owner-only export returned just the settled label with its task index, submission address, and fingerprint. |
| Proof-of-concept release | Rehearse using a fresh environment and a test mint, confirm the deployed program and generated client use the same program ID, and have the team initialize the protocol at deployment. |

The app stores answers, review notes, and rejection reasons in D1 and checks their fingerprints against finalized Solana accounts. The organization sees a preview after acceptance and receives the complete answer after settlement. The on-chain program records reviewer verdicts and owns the escrow. Follow Revision 2's proof-of-concept limits for stale submissions, destination freezes, and initial admin setup. The specification requires upgrade-authority-gated setup before mainnet.

## Product reference

Zonem AI's submission describes a marketplace where organizations fund annotation work through Solana escrow, contributors label the data, and multiple reviewers validate it. Use that organization-to-contributor workflow to guide the LabelVault demo. [Zonem AI on Colosseum](https://colosseum.com/projects/explore/zonem-ai)

Rehearse one small dataset from CSV import through funding, submission, review, settlement, and export. Include a split review that requires a third vote and a separate owner rejection within the approval window. Verify that the export contains only settled answers. Third-party arbitration is a separate product decision beyond Revision 2.

## Dataset and export API

- Campaign input accepts either `prompts` or `dataset: { format, text }`. CSV uses a `prompt` column and JSONL uses a `prompt` field per record. Import order determines the zero-based task indices. Invalid rows produce HTTP 422 with `issues` containing physical line numbers and messages. The import limit is 200 tasks with up to 2,000 characters per prompt.
- `POST /api/vault` with `op: "previewCampaign"` validates the campaign and returns the task count, mint decimals, and funding amounts as base-unit strings. `op: "stage"` accepts the same import and returns its quote with the draft ID. The client signs the funding transaction after viewing the quote.
- `GET /api/vault?campaign=<address>` returns `detail.progress`, with counts from finalized submission accounts. The campaign owner can download `GET /api/vault?campaign=<address>&export=jsonl`. Each row includes the original task index and prompt, the settled answer, its fingerprint, and the submission address. The `X-LabelVault-Settled-Count` and `X-LabelVault-Exported-Count` headers disclose any settled submissions that lack verified, published answer content.

## Verify locally

Requirements are Node.js 22.13+, the Solana SBF build tools, and Surfpool. Run from the workspace root to build the program and start an offline validator on loopback.

```sh
NO_DNA=1 cargo build-sbf -- --locked
NO_DNA=1 surfpool start --offline --no-deploy --airdrop-amount 0 --ci --port 18899 --ws-port 18900
```

In another terminal, run from `web/`.

```sh
npm ci
npm run check
npm run test:backend
npm run demo
```

The rehearsal loads the compiled program into a fresh validator and creates a temporary test wallet in memory. `LABELVAULT_RPC` can select another loopback validator. For an existing local validator, set `LABELVAULT_KEYPAIR` to the file for its funded **test** admin. `LABELVAULT_FUZZ_SEED` sets the repeatable sequence seed.

For the API check, use a fresh validator and fresh local D1 state. Build the Worker with `npm run build`, then run the following from `web/`.

```sh
labelvault_d1_dir=$(mktemp -d)
for migration in drizzle/0000_sour_eternals.sql drizzle/0001_special_ulik.sql; do
  node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js \
    d1 execute DB --local --config dist/server/wrangler.json \
    --persist-to "$labelvault_d1_dir" --file "$migration" || break
done
node --import ./scripts/sites-env.mjs ./node_modules/wrangler/bin/wrangler.js \
  dev --local --config dist/server/wrangler.json --persist-to "$labelvault_d1_dir" \
  --ip 127.0.0.1 --port 18777 --inspector-port 0 --var SOLANA_RPC_URL:http://127.0.0.1:18899
```

Run `npm run check:site` in another terminal from `web/`. It uses the loopback Worker on port 18777 by default. `LABELVAULT_SITE` and `LABELVAULT_RPC` override the two loopback URLs. `LABELVAULT_DEMO_STATE` can redirect the synthetic run summary from its default location in `.demo/local-site.json`.
