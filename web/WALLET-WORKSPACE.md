# Wallet workspace

Open [the wallet workspace](https://labelvault-five.vercel.app/wallet) in Chrome. Select the intended account in Phantom and enable Solana Devnet. Use Devnet SOL for each participant’s transaction fees and account rent. Connecting and reading roles are free.

## Run a campaign

1. If the protocol has no configuration, only the upgrade authority can initialize it. **Preview 72-hour setup** simulates a permanent program-wide owner veto period. The initial authority also receives the admin, treasury and buyback roles. Review the destinations before signing. This setup is needed only once.
2. Use the organization account to fund one to three tasks. Choose a CSV or JSONL with a prompt field, or use the three tickets. Funding creates a new six-decimal SPL test mint, mints 5 tokens per task and deposits them in escrow. The organization retains mint authority. These tokens are separate from existing balances.
3. Under **Labeller access**, the campaign owner approves a labeller’s public Solana address. Under **Reviewer access**, the admin approves each reviewer address separately across all campaigns. Revoke access in the same panels. A third reviewer can break a split vote.
4. Switch Phantom to the labeller. Reconnect if Phantom drops the session. Confirm the wallet address, select a task, write an answer and preview the submission. Every action requires a successful simulation followed by an explicit wallet signature.
5. Switch to each authorized reviewer. Check the verified answer, choose approve or reject, rate it and write a note. The program allows one vote per address and bars the author and campaign owner. After two matching approvals a fresh owner veto window starts. Two matching rejections release the task funds. If voting times out, use the expiry action.
6. After the actual veto deadline, settle the submission. Each approving reviewer claims their own fee. The organization can export verified settled labels as JSONL, close the campaign to stop new submissions and withdraw released funds.

## Storage and verification

Use non-sensitive test data. Accounts in the same browser profile share plaintext prompts and answers. Across devices, privately pass the downloaded campaign JSON from owner to labeller and the updated file from labeller to reviewers and owner. Import only from trusted sources. Prompt text is not authenticated by the program. LabelVault checks answers against on-chain hashes and reads permissions, deadlines, votes and payouts from Solana. The UI hides actions based on these reads. The program enforces authorization at execution.

Use **Refresh permissions** for external changes. Switching wallets clears outstanding previews. If confirmation times out, check the transaction on Explorer and refresh before retrying. The local demo at the site root uses simulated roles and balances and has a separate clock.

## Offline regression test

Build the Anchor program first. In a fresh terminal, start an isolated validator with the following command.

```sh
NO_DNA=1 surfpool start --offline --no-deploy --airdrop-amount 0 --ci --no-studio --port 18939 --ws-port 18940
```

From web, run `NO_DNA=1 node --import tsx cli/wallet-rehearsal.ts` with LABELVAULT_KEYPAIR unset. Six disposable wallets exercise role approvals, revocation, vote conflicts, rejection of tampered answers, owner veto, deadline enforcement, settlement, claims and withdrawal. Time travel is confined to this offline test.
