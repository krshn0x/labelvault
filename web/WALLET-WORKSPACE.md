# Wallet workspace

Select your intended account in Phantom and enable Solana Devnet. In Chrome, choose **Connect wallet** on the [homepage](https://labelvault-five.vercel.app/) or in the [wallet workspace](https://labelvault-five.vercel.app/wallet). Confirm in Phantom. Your address in the homepage header opens a menu with **Open workspace** and **Disconnect**. Use Devnet SOL for each participant’s transaction fees and account rent. Connecting and reading roles are free.

Any connected wallet can prepare a new campaign. One address can own a campaign, label in a second and review in a third. Within a campaign, owners cannot label or review their own tasks. Labeller access takes precedence over a reviewer profile. An address that has already voted cannot be assigned labelling work in that campaign. An author stays ineligible to review that campaign even after labeller access is revoked. Campaign creation on Devnet requires protocol setup and enough test SOL for escrow, fees and rent. Keep the form open while waiting for setup, then select **Refresh permissions**.

## Open your wallet library

Select **Sign in & sync** and review the free Phantom message. A single-use challenge lasts five minutes. The session lasts eight hours. Sign in separately on each device with the same Phantom address. **My campaigns**, **Labelling tasks** and **Review queue** show your campaigns for each role. Select a synced campaign to resume your last task. Choose **Refresh library** after a new invitation.

For a campaign created before sync, sign in on the original browser and domain. Select **Open local dataset** under **My campaigns**, check the prompts and select **Sync this campaign**. Alternatively import your trusted campaign backup first. Only the owner can sync the original name and prompts. This does not fund another escrow. If you lose all copies before sync, Devnet can recover the address and counts but cannot restore the prompts.

## Run a campaign

1. If the protocol has no configuration, only the upgrade authority can initialize it. **Review setup** simulates a permanent program-wide owner veto period. The initial authority also receives the admin, treasury and buyback roles. Review the destinations before signing. This setup is needed only once.
2. Enter the campaign name, upload a CSV or JSONL with 1–200 prompts and check the Devnet SOL balance. Enter the reward in SOL. For three tasks at 0.002 SOL each the escrow deposit is 0.015 SOL. Campaign and escrow rent and network fees are extra. The wallet wraps the exact deposit for classic SPL escrow and recovers the temporary account rent in the same transaction. Click **Review funding**, inspect the escrow amount and network fee, then click **Fund campaign in Phantom** to open the signature request. Wait for confirmation and check that the campaign appears in the library. The app never mints funds.
3. Under **Authorize labeller**, the campaign owner approves a labeller’s public Solana address. Under **Authorize reviewers**, the admin approves each reviewer address separately across all campaigns. Revoke access in the same panels. Use a different address for each participant. A third reviewer can break a split vote. The app checks for conflicting roles within the selected campaign. Reviewer authorization itself is program-wide. Under **Share with reviewers** the owner shares each synced campaign with specific approved reviewers. Removing a share stops future dataset reads. Revoke program approval separately to remove voting rights.
4. Switch Phantom to the labeller. Reconnect if Phantom drops the session. Confirm the wallet address, select a task, write an answer and preview the submission. Every action requires a successful simulation followed by an explicit wallet signature.
5. Switch to each authorized reviewer. Check the verified answer, choose approve or reject, rate it and write a note. The program allows one vote per address and bars the author and campaign owner. After two matching approvals a fresh owner veto window starts. Two matching rejections release the task funds. If voting times out, use the expiry action.
6. After the actual veto deadline, settle the submission. Labeller, treasury and buyback payouts arrive as wrapped SOL. Reviewer claims and owner refunds in SOL campaigns unwrap automatically. Each approving reviewer claims their own fee. The organization can export verified settled labels as JSONL, close the campaign to stop new submissions and withdraw released funds.

## Storage and verification

Use non-sensitive test data. Supabase stores campaign content as readable text with server-enforced access. The server checks Devnet permissions and verifies the author and fingerprint before saving answers, review notes and veto reasons. The program does not authenticate prompt text. Only your own notes are returned to you. The organization can export settled answers. Local backups and unsynced changes are plaintext on the device. Use a separate browser profile on shared machines. Revocation cannot recall copies already downloaded.

If a transaction confirms but upload fails, use **Retry sync** in the original browser. Never submit the transaction again just to upload the text. After retrying, reopen the campaign from the library.

Use **Refresh permissions** for external changes. Switching wallets clears outstanding previews. If confirmation times out, check the transaction on Explorer and refresh before retrying. The homepage and legacy links lead to the same wallet workspace. No role selectors or clock controls are available.

## Offline regression test

Build the Anchor program first. In a fresh terminal, start an isolated validator with the following command.

```sh
NO_DNA=1 surfpool start --offline --no-deploy --airdrop-amount 0 --ci --no-studio --port 18939 --ws-port 18940
```

From web, run `NO_DNA=1 node --import tsx cli/wallet-rehearsal.ts` with LABELVAULT_KEYPAIR unset. Six disposable wallets exercise role approvals, revocation, vote conflicts, rejection of tampered answers, owner veto, deadline enforcement, settlement, claims and withdrawal. Time travel is confined to this offline test.
