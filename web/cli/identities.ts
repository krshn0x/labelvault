// Creates any missing persistent demo identities and prints their public addresses.
// Offline: it never contacts an RPC, funds wallets or creates the mint on chain.
import { createMissingIdentities, loadIdentities } from "./identity";
import { log } from "./fixture";

const dir = process.env.LABELVAULT_IDENTITY_DIR;
if (!dir) throw new Error("Set LABELVAULT_IDENTITY_DIR to a private directory outside the repository");
const { created } = await createMissingIdentities(dir);
const { addresses, dir: resolved } = await loadIdentities(dir);
log({ identityDir: resolved, created, addresses,
  next: [
    "Back up this directory; reviewer fees and payout funds are unrecoverable without it",
    "Build the Worker with LABELVAULT_MINT set to the mint address",
    "Confirm treasury and buyback before passing them as LABELVAULT_TREASURY and LABELVAULT_BUYBACK. Changing destinations later requires admin authorization",
  ] });
