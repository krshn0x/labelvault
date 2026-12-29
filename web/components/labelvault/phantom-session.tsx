"use client";

import { createContext, useContext, useEffect, useRef, useState, type ReactNode } from "react";
import { getWallets } from "@wallet-standard/app";
import type { Account, Provider, WalletConnection } from "./types";

const sessionKey = "labelvault:phantom:connected";
function remember(connected: boolean) {
  try {
    if (connected) sessionStorage.setItem(sessionKey, "1");
    else sessionStorage.removeItem(sessionKey);
  } catch {
    // The in-memory connection still works if the browser disables storage.
  }
}

export function errorText(e: unknown) {
  const code = e && typeof e === "object" && "code" in e ? e.code : undefined;
  if (code === 4001) return "Request declined in Phantom. You can try again.";
  if (code === -32002)
    return "Phantom already has a request open. Check the extension in your browser toolbar.";
  const message = e instanceof Error ? e.message : "The wallet request was cancelled. Please retry.";
  if (/429|too many requests/i.test(message))
    return "Devnet is rate limiting requests. Wait a minute, then refresh permissions.";
  if (/failed to fetch|networkerror|timed out/i.test(message))
    return "Could not reach Solana Devnet. Check your network and refresh permissions before retrying.";
  return message;
}
function phantom() {
  return getWallets()
    .get()
    .find((p) => p.name === "Phantom" && p.features["standard:connect"]);
}
export function active(accounts: readonly Account[]) {
  return accounts.find((a) => a.chains.some((c) => c.startsWith("solana:")));
}

function clearWorkspace(wallet: string) {
  void fetch("/api/workspace", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ action: "logout", wallet }),
    keepalive: true,
  }).catch(() => {});
}

function useConnection() {
  const [wallet, setWallet] = useState<WalletConnection>();
  const [message, setMessage] = useState("");
  const [connecting, setConnecting] = useState(false);
  const attempt = useRef(0);
  function select(provider: Provider, accounts: readonly Account[]) {
    const account = active(accounts);
    remember(!!account);
    setWallet(account ? { provider, account } : undefined);
    setMessage(account ? "" : "Select a Solana account in Phantom and reconnect.");
  }
  useEffect(() => {
    const registry = getWallets();
    // Restore only an explicit connection from this tab. Phantom remains the source of the address.
    try {
      if (!sessionStorage.getItem(sessionKey)) return;
    } catch {
      return;
    }
    function restore() {
      const p = phantom();
      if (!attempt.current && p && active(p.accounts)) select(p, p.accounts);
    }
    const id = window.setTimeout(restore, 0);
    const stop = registry.on("register", restore);
    return () => {
      clearTimeout(id);
      stop();
    };
  }, []);
  const provider = wallet?.provider;
  useEffect(() => {
    if (!provider) return;
    const events = provider.features["standard:events"] as
      { on?: (e: "change", cb: (v: { accounts?: readonly Account[] }) => void) => () => void } | undefined;
    return events?.on?.("change", ({ accounts }) => {
      if (accounts) {
        if (wallet && active(accounts)?.address !== wallet.account.address)
          clearWorkspace(wallet.account.address);
        attempt.current++;
        setConnecting(false);
        select(provider, accounts);
      }
    });
  }, [provider, wallet]);
  async function connect() {
    const id = ++attempt.current;
    setConnecting(true);
    setMessage("");
    try {
      const p = phantom();
      if (!p) throw Error("Open this page in Chrome with Phantom installed and enabled.");
      const feature = p.features["standard:connect"] as {
        connect: () => Promise<{ accounts: readonly Account[] }>;
      };
      const { accounts } = await feature.connect();
      if (id === attempt.current) select(p, accounts);
    } catch (e) {
      if (id === attempt.current) setMessage(errorText(e));
    } finally {
      if (id === attempt.current) setConnecting(false);
    }
  }
  async function disconnect() {
    const id = ++attempt.current;
    if (wallet) clearWorkspace(wallet.account.address);
    remember(false);
    setWallet(undefined);
    setMessage("");
    try {
      await (
        provider?.features["standard:disconnect"] as { disconnect?: () => Promise<void> }
      )?.disconnect?.();
    } catch {
      if (id === attempt.current) setMessage("Local session cleared. Check Phantom before reconnecting.");
    }
  }
  function cancel() {
    attempt.current++;
    setConnecting(false);
  }
  return { wallet, message, connecting, connect, disconnect, cancel };
}

const PhantomContext = createContext<ReturnType<typeof useConnection> | null>(null);

export function PhantomSession({ children }: { children: ReactNode }) {
  const session = useConnection();
  return <PhantomContext.Provider value={session}>{children}</PhantomContext.Provider>;
}

export function usePhantom() {
  const session = useContext(PhantomContext);
  if (!session) throw Error("Missing PhantomSession");
  return session;
}
