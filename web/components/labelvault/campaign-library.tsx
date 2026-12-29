"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { address } from "@solana/kit";
import { Cloud, RefreshCw } from "lucide-react";
import { DEVNET_RPC, rpcFor, toBase64 } from "@/shared/chain";
import { verifyDevnetRpc } from "@/shared/network";
import { type CampaignRow, discover } from "@/shared/discovery";
import { dataset, type Dataset } from "@/shared/wallet-roles";
import type { Action, Remote } from "@/shared/workspace";
import { active, errorText } from "./phantom-session";
import { shortAddress, type WalletConnection, type Account } from "./types";

const rpc = rpcFor(DEVNET_RPC);
const legacy = "labelvault:wallet:v1:";
const groups = { owner: "My campaigns", trainer: "Labelling tasks", reviewer: "Review queue" };
type SignMessage = {
  signMessage: (input: {
    account: Account;
    message: Uint8Array;
  }) => Promise<{ signature: Uint8Array; signedMessage: Uint8Array }[]>;
};
type Session = { configured: boolean; authenticated: boolean };
type Pending = Extract<Action, { action: "entry" | "publish" }>;
export function useLibrary(wallet: WalletConnection) {
  const actor = address(wallet.account.address);
  const [rows, setRows] = useState<CampaignRow[]>([]);
  const [remote, setRemote] = useState<Remote>();
  const [session, setSession] = useState<Session>();
  const [warning, warn] = useState("");
  const [device, setDevice] = useState<string[]>([]);
  const [pending, setPending] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const revision = useRef(0);
  const prefix = "labelvault:pending:v1:" + actor + ":";
  const request = useCallback(
    async <T,>(payload: object): Promise<T> => {
      if (active(wallet.provider.accounts)?.address !== actor)
        throw Error("Wallet changed. Reconnect to continue.");
      const res = await fetch("/api/workspace", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ wallet: actor, ...payload }),
      });
      if (res.status === 401) {
        setSession({ configured: true, authenticated: false });
        setRemote(undefined);
      }
      const result = await res.json();
      if (!res.ok) throw Error(result.error || "Sync unavailable. Try again.");
      if (active(wallet.provider.accounts)?.address !== actor)
        throw Error("Wallet changed. Reconnect to continue.");
      return result;
    },
    [actor, wallet],
  );
  const refresh = useCallback(async () => {
    const id = ++revision.current;
    setLoading(true);
    warn("");
    try {
      try {
        const keys = Object.keys(localStorage);
        setDevice(keys);
        setPending(keys.filter((k) => k.startsWith(prefix)));
      } catch {
        setDevice([]);
      }
      const status = await request<Session>({ action: "status" });
      if (id !== revision.current) return;
      setSession(status);
      if (status.authenticated) {
        const result = await request<{ rows: CampaignRow[] }>({ action: "list" });
        if (id === revision.current) setRows(result.rows);
      } else {
        setRemote(undefined);
        await verifyDevnetRpc(rpc);
        const found = await discover(rpc, actor);
        if (id === revision.current) setRows(found);
      }
    } catch (e) {
      if (id === revision.current) warn(errorText(e));
    } finally {
      if (id === revision.current) setLoading(false);
    }
  }, [request, actor, prefix]);
  useEffect(() => {
    const timer = setTimeout(() => void refresh(), 0);
    return () => {
      clearTimeout(timer);
    };
  }, [refresh]);
  async function login() {
    const signer = wallet.provider.features["solana:signMessage"] as SignMessage | undefined;
    if (!signer) throw Error("Enable message signing in Phantom.");
    const challenge = await request<{ id: string; message: string }>({ action: "challenge" });
    const message = new TextEncoder().encode(challenge.message);
    const [proof] = await signer.signMessage({ account: wallet.account, message });
    if (!proof || toBase64(message) !== toBase64(proof.signedMessage))
      throw Error("Phantom returned a different message.");
    await request({ action: "verify", id: challenge.id, signature: toBase64(proof.signature) });
    await refresh();
  }
  async function open(campaign: string, index?: number) {
    try {
      const result = await request<Remote>({ action: "load", campaign, index });
      setRemote(result);
      setRows((old) => old.map((row) => (row.campaign === campaign ? { ...row, index: result.index } : row)));
      return result;
    } catch (e) {
      setRemote(undefined);
      throw e;
    }
  }
  async function save(change: Pending) {
    const key =
      prefix + change.campaign + (change.action === "entry" ? ":" + change.kind + ":" + change.index : "");
    try {
      localStorage.setItem(key, JSON.stringify(change));
      setPending((old) => [...new Set([...old, key])]);
    } catch {
      await request(change);
      return;
    }
    await request(change);
    localStorage.removeItem(key);
    setPending((old) => old.filter((k) => k !== key));
  }
  async function retry() {
    for (const key of pending) {
      const change = JSON.parse(localStorage.getItem(key)!) as Pending;
      if (change) await save(change);
    }
    await refresh();
  }
  return {
    rows,
    remote,
    session,
    warning,
    pending,
    device,
    loading,
    login,
    request,
    refresh,
    open,
    save,
    retry,
    clear: () => setRemote(undefined),
  };
}
export function CampaignLibrary({
  library,
  disabled,
  run,
  open,
  local,
  prefix,
}: {
  library: ReturnType<typeof useLibrary>;
  disabled: boolean;
  run: (label: string, fn: () => Promise<void>) => void;
  open: (key: string) => Promise<void>;
  local: (data: Dataset) => void;
  prefix: string;
}) {
  const { rows, session, loading, warning, refresh, login, pending, retry } = library;
  const signed = session?.authenticated;
  return (
    <fieldset disabled={disabled || loading} className="panel stack wv-library">
      <div className="line">
        <div className="actions">
          <Cloud size={18} />
          <h2 id="campaign-library">Wallet library</h2>
        </div>
        <div className="actions">
          {session?.configured && !signed && (
            <button
              className="button primary"
              onClick={() => run("Sign the free message in Phantom…", login)}
            >
              Sign in &amp; sync
            </button>
          )}
          <button className="text-button" onClick={() => void refresh()}>
            <RefreshCw size={14} />
            Refresh library
          </button>
        </div>
      </div>
      <p className="muted">
        {loading
          ? "Finding campaigns…"
          : signed
            ? "Signed in · Open a campaign to resume your last task on any device. New campaigns and verified submissions sync automatically."
            : session?.configured
              ? "Sign a free Phantom message to open private datasets and sync your work. No SOL is spent."
              : "Devnet discovery only. Cloud sync is unavailable."}
      </p>
      {warning && (
        <p role="alert" className="notice error">
          {warning}
        </p>
      )}
      {pending.length > 0 && (
        <p className="notice">
          {pending.length} changes saved locally.{" "}
          {signed ? (
            <button className="text-button" onClick={() => run("Retrying sync…", retry)}>
              Retry sync
            </button>
          ) : (
            "Sign in to retry sync."
          )}
        </p>
      )}
      <div className="wv-pair">
        {(Object.keys(groups) as CampaignRow["role"][]).map((role) => {
          const group = rows.filter((row) => row.role === role);
          return (
            <section key={role} className="wv-group">
              <div className="line">
                <h3>{groups[role]}</h3>
                <span>{group.length}</span>
              </div>
              {!group.length && (
                <p className="muted">
                  {role === "reviewer" && !signed ? "Sign in to check invitations." : "No campaigns yet."}
                </p>
              )}
              {group.map((row) => {
                const fromDevice =
                  role === "owner" &&
                  !row.name &&
                  (signed || session?.configured === false) &&
                  (library.device.includes(prefix + row.campaign) ||
                    library.device.includes(legacy + row.campaign));
                return (
                  <button
                    key={row.campaign}
                    className="wv-row"
                    disabled={!fromDevice && !row.name}
                    onClick={() =>
                      run("Opening campaign…", async () => {
                        if (fromDevice) {
                          const copy = dataset(
                            JSON.parse(
                              localStorage.getItem(prefix + row.campaign) ||
                                localStorage.getItem(legacy + row.campaign) ||
                                "null",
                            ),
                          );
                          if (copy.campaign !== row.campaign || copy.prompts.length !== row.count)
                            throw Error("Local data differs from the Devnet campaign.");
                          local({ ...copy, answers: copy.prompts.map(() => "") });
                        } else await open(row.campaign);
                      })
                    }
                  >
                    <strong>{row.name ?? shortAddress(row.campaign, 7, 6)}</strong>
                    <span>
                      {row.submitted}/{row.count} submitted · {row.open ? "Open" : "Closed"}
                    </span>
                    <span>
                      {row.name
                        ? "Resume task " + ((row.index ?? 0) + 1)
                        : fromDevice
                          ? "Open local dataset"
                          : !signed && session?.configured
                            ? "Sign in to open"
                            : role === "owner"
                              ? "Sync from original browser"
                              : "Awaiting owner sync"}
                    </span>
                  </button>
                );
              })}
            </section>
          );
        })}
      </div>
    </fieldset>
  );
}

export function ReviewerSharing({
  reviewers,
  share,
}: {
  reviewers: string[];
  share: (target: string, revoke: boolean) => void;
}) {
  const [target, setTarget] = useState("");
  return (
    <section className="panel stack form">
      <h2>Share with reviewers</h2>
      <p className="muted">
        Give an approved reviewer access to this campaign’s prompts and submitted answers. Removing access
        here leaves their program approval unchanged.
      </p>
      <div className="wv-pair">
        <label>
          Reviewer wallet
          <input
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            placeholder="Paste an approved public address"
          />
        </label>
        <div className="actions">
          <button
            className="button outline"
            disabled={!target.trim()}
            onClick={() => share(target.trim(), false)}
          >
            Share campaign
          </button>
        </div>
      </div>
      {reviewers.map((key) => (
        <div className="line" key={key}>
          <span>{key}</span>
          <button className="text-button" onClick={() => share(key, true)}>
            Remove access
          </button>
        </div>
      ))}
    </section>
  );
}
