"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { getWallets } from "@wallet-standard/app";
import { address } from "@solana/kit";
import { ArrowLeft, CheckCircle2, RefreshCw, ShieldCheck, Wallet, ExternalLink } from "lucide-react";
import {
  type Account,
  type Provider,
  type WalletConnection,
  shortAddress,
} from "@/components/labelvault/types";
import { DEVNET_CHAIN, DEVNET_RPC, hex, rpcFor } from "@/shared/chain";
import { SubmissionStatus as Status } from "@/shared/generated";
import { parseDataset } from "@/shared/dataset";
import { verifyDevnetRpc } from "@/shared/network";
import { sol, units } from "@/shared/wallet-funding";
import { preview, signAndSend, confirm, type Preview } from "@/shared/live-signing";
import { dataset, propose, readRoles, type Roles, type Dataset, type Request } from "@/shared/wallet-roles";
import "./wallet.css";

const rpc = rpcFor(DEVNET_RPC);
const prefix = "labelvault:wallet:v1:";
const sample = [
  "My order arrived, but I was charged twice.",
  "Tracking says delivered, but my parcel is missing.",
  "These shoes are too small. Can I send them back?",
].map((q) => "Route to Billing, Delivery or Returns and explain why. " + q);
const errorText = (e: unknown) =>
  e instanceof Error ? e.message : "The request was cancelled. Please retry.";
function download(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/octet-stream" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
function explorer(id: string, tx = false) {
  return (
    <a
      className="address"
      target="_blank"
      rel="noreferrer"
      title={id}
      href={`https://explorer.solana.com/${tx ? "tx" : "address"}/${id}?cluster=devnet`}
    >
      {shortAddress(id)} <ExternalLink size={13} />
    </a>
  );
}
type Signing = {
  supportedTransactionVersions: readonly (number | string)[];
  signTransaction: (input: {
    account: Account;
    transaction: Uint8Array;
    chain: string;
  }) => Promise<readonly { signedTransaction: Uint8Array }[]>;
};
function phantom() {
  return getWallets()
    .get()
    .find((p) => p.name === "Phantom" && p.features["standard:connect"]);
}
function active(accounts: readonly Account[]) {
  return accounts.find((a) => a.chains.some((c) => c.startsWith("solana:")));
}
export default function WalletPage() {
  const [wallet, setWallet] = useState<WalletConnection>();
  const [message, setMessage] = useState("");
  const [connecting, setConnecting] = useState(false);
  const attempt = useRef(0);
  function select(provider: Provider, accounts: readonly Account[]) {
    const account = active(accounts);
    setWallet(account ? { provider, account } : undefined);
    setMessage(account ? "" : "Select a Solana account in Phantom and reconnect.");
  }
  useEffect(() => {
    const provider = phantom();
    if (!provider || !active(provider.accounts)) return;
    const id = window.setTimeout(() => {
      if (!attempt.current) select(provider, provider.accounts);
    }, 0);
    return () => clearTimeout(id);
  }, []);
  const provider = wallet?.provider;
  useEffect(() => {
    if (!provider) return;
    const events = provider.features["standard:events"] as
      { on?: (e: "change", cb: (v: { accounts?: readonly Account[] }) => void) => () => void } | undefined;
    return events?.on?.("change", ({ accounts }) => {
      if (accounts) {
        attempt.current++;
        setConnecting(false);
        select(provider, accounts);
      }
    });
  }, [provider]);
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
    attempt.current++;
    setWallet(undefined);
    setMessage("");
    try {
      await (
        provider?.features["standard:disconnect"] as { disconnect?: () => Promise<void> }
      )?.disconnect?.();
    } catch {
      setMessage("Local session cleared. Check Phantom before reconnecting.");
    }
  }
  return (
    <div className="wv">
      <header className="header">
        <div className="header-inner">
          <Link href="/?view=work" className="text-button">
            <ArrowLeft size={16} /> Local demo
          </Link>
          <div className="header-controls">
            <span className="network">
              <i />
              Devnet
            </span>
            {wallet && (
              <button className="button outline" onClick={disconnect}>
                Disconnect
              </button>
            )}
          </div>
        </div>
      </header>
      <main className="stack">
        <div className="line">
          <div>
            <p className="eyebrow">LABELVAULT / SOLANA DEVNET</p>
            <h1>Wallet workspace</h1>
          </div>
          {wallet && (
            <div className="actions">
              <Wallet size={17} />
              {explorer(wallet.account.address)}
            </div>
          )}
        </div>
        {message && (
          <p className="notice error" role="alert">
            {message}
          </p>
        )}
        {!wallet ? (
          <section className="panel stack">
            <div className="tile-icon">
              <ShieldCheck size={22} />
            </div>
            <h2>Connect your participant account</h2>
            <p>
              Choose an account in Phantom. LabelVault checks its on-chain permissions before showing
              labelling, review or campaign controls.
            </p>
            <p className="muted">
              Each participant signs their own actions and needs Devnet SOL for fees and account rent.
              Connecting is free.
            </p>
            <div className="actions">
              <button className="button primary" disabled={connecting} onClick={connect}>
                <Wallet size={16} />
                {connecting ? "Check Phantom…" : "Connect Phantom"}
              </button>
              {connecting && (
                <button
                  className="button outline"
                  onClick={() => {
                    attempt.current++;
                    setConnecting(false);
                  }}
                >
                  Cancel
                </button>
              )}
            </div>
          </section>
        ) : (
          <Workspace key={wallet.account.address} wallet={wallet} />
        )}
      </main>
    </div>
  );
}
function Workspace({ wallet }: { wallet: WalletConnection }) {
  const actor = address(wallet.account.address);
  const [data, setData] = useState<Dataset>();
  const [index, setIndex] = useState(0);
  const [saved, setSaved] = useState<string[]>([]);
  const [state, setState] = useState<Roles>();
  const [busy, setBusy] = useState("Checking permissions…");
  const [error, setError] = useState("");
  const [receipt, setReceipt] = useState("");
  const [prepared, setPrepared] = useState<{ p: Preview; save?: Dataset }>();
  const [revision, refresh] = useState(0);
  const [now, setNow] = useState(0);
  const [prompts, setPrompts] = useState(sample);
  const alive = useRef(false);
  const dialog = useRef<HTMLDialogElement>(null);
  const work = state?.work;
  const signing = wallet.provider.features["solana:signTransaction"] as Signing | undefined;
  const supported =
    wallet.account.chains.includes(DEVNET_CHAIN) &&
    wallet.account.features.includes("solana:signTransaction") &&
    signing?.supportedTransactionVersions.includes(0);
  function assertActive() {
    if (!alive.current || active(wallet.provider.accounts)?.address !== actor)
      throw Error("Phantom account changed. Reconnect to check access.");
  }
  useEffect(() => {
    alive.current = true;
    const tick = () => setNow(Math.floor(Date.now() / 1000));
    const timer = window.setInterval(tick, 1000);
    const init = window.setTimeout(() => {
      tick();
      try {
        const keys = Object.keys(localStorage)
          .filter((k) => k.startsWith(prefix) && k !== prefix + "current")
          .map((k) => k.slice(prefix.length));
        setSaved(keys);
        const last = localStorage.getItem(prefix + "current");
        if (last && keys.includes(last)) setData(dataset(JSON.parse(localStorage.getItem(prefix + last)!)));
      } catch {
        setError("Unable to load the saved campaign. Import a campaign file.");
      }
    }, 0);
    return () => {
      alive.current = false;
      clearInterval(timer);
      clearTimeout(init);
    };
  }, []);
  useEffect(() => {
    let cancelled = false;
    async function load() {
      await verifyDevnetRpc(rpc);
      const next = await readRoles(rpc, actor, data, index);
      if (!cancelled) setState(next);
    }
    load()
      .catch((e) => {
        if (!cancelled) setError(errorText(e));
      })
      .finally(() => {
        if (!cancelled) setBusy("");
      });
    return () => {
      cancelled = true;
    };
  }, [actor, data, index, revision]);
  useEffect(() => {
    if (prepared) dialog.current?.showModal();
    else dialog.current?.close();
  }, [prepared]);
  function reload(next = data, i = index) {
    setError("");
    setState(undefined);
    setPrepared(undefined);
    setBusy("Checking permissions…");
    setData(next);
    setIndex(i);
    refresh((v) => v + 1);
  }
  function select(next?: Dataset) {
    try {
      if (next) {
        localStorage.setItem(prefix + next.campaign, JSON.stringify(next));
        localStorage.setItem(prefix + "current", next.campaign);
        setSaved((s) => [next.campaign, ...s.filter((k) => k !== next.campaign)]);
      } else localStorage.removeItem(prefix + "current");
    } catch {
      setError("Storage unavailable. Allow browser storage before continuing.");
      return;
    }
    if (next) reload(next, 0);
    else {
      setData(undefined);
      setIndex(0);
      setState(undefined);
      setError("");
      setBusy("Checking permissions…");
      refresh((v) => v + 1);
    }
  }
  async function execute(label: string, fn: () => Promise<void>) {
    if (busy) return;
    setBusy(label);
    setError("");
    try {
      await fn();
    } catch (e) {
      setError(errorText(e));
    } finally {
      setBusy("");
    }
  }
  async function openFile(file: File, importCampaign = false) {
    if (file.size > 450000) throw Error("Choose a file under 450 KB.");
    const text = await file.text();
    if (!importCampaign) {
      const items = parseDataset({
        format: file.name.toLowerCase().endsWith(".csv") ? "csv" : "jsonl",
        text,
      });
      if (!items.length || items.length > 3 || items.some((v) => v.length > 2000))
        throw Error("Choose 1–3 prompts, each under 2,001 characters.");
      setPrompts(items);
      return;
    }
    const next = dataset(JSON.parse(text));
    await verifyDevnetRpc(rpc);
    const prev = localStorage.getItem(prefix + next.campaign);
    if (prev) {
      const old = dataset(JSON.parse(prev));
      if (JSON.stringify(old.prompts) !== JSON.stringify(next.prompts))
        throw Error("Prompts differ from this browser’s saved campaign.");
      next.answers = next.answers.map((a, i) => a || old.answers[i]);
    }
    const verified = (await readRoles(rpc, actor, next)).work;
    if (!verified || next.answers.some((a, i) => a && !verified.answers[i]))
      throw Error("An answer does not match its on-chain fingerprint.");
    assertActive();
    select(next);
  }
  function simulate(request: Request) {
    void execute("Simulating on Devnet…", async () => {
      if (!supported) throw Error("Enable Solana Devnet signing in Phantom.");
      assertActive();
      await verifyDevnetRpc(rpc);
      const { plan, save } = await propose(rpc, actor, request, data, index);
      const p = await preview(rpc, actor, plan, 0);
      assertActive();
      setPrepared({ p, save });
    });
  }
  async function sign() {
    if (!prepared || !signing) return;
    const { p, save } = prepared;
    setReceipt("");
    setPrepared(undefined);
    await verifyDevnetRpc(rpc);
    assertActive();
    const sig = await signAndSend(
      rpc,
      p,
      async (transaction) => {
        assertActive();
        const [result] = await signing.signTransaction({
          account: wallet.account,
          chain: DEVNET_CHAIN,
          transaction,
        });
        assertActive();
        // Keep the plaintext available even if the RPC times out after submission.
        if (save) {
          localStorage.setItem(prefix + save.campaign, JSON.stringify(save));
          setSaved((s) => [save.campaign, ...s.filter((k) => k !== save.campaign)]);
        }
        return result.signedTransaction;
      },
      (signature) => {
        setReceipt(signature);
        setBusy("Confirming on Devnet…");
      },
    );
    await confirm(rpc, sig);
    if (!alive.current) return;
    if (save) {
      localStorage.setItem(prefix + "current", save.campaign);
    }
    reload(save ?? data, save?.campaign !== data?.campaign && save ? 0 : index);
  }
  const roles = [
    state?.admin && "Admin",
    work?.owner && "Organization",
    work?.trainer && "Labeller",
    state?.reviewer && "Reviewer",
  ].filter(Boolean);
  const disabled = !!busy || !!prepared;
  const sub = work?.sub,
    answer = work?.answers[index],
    expired = !!sub && now >= Number(sub.windowEnd);
  const status = sub
    ? ["In review", "Owner window", "Reviewers rejected", "Owner vetoed", "Settled", "Expired"][sub.status]
    : work?.open
      ? "Open"
      : "Closed";
  function exportSettled() {
    if (!data || !work) return;
    const rows = work.subs.flatMap((s, i) =>
      s?.status === Status.Settled && work.answers[i]
        ? [
            JSON.stringify({
              campaign: work.key,
              taskIndex: i,
              prompt: data.prompts[i],
              answer: work.answers[i],
              answerFingerprint: hex(s.answerHash),
            }),
          ]
        : [],
    );
    download("settled-labels.jsonl", rows.join("\n") + "\n");
  }
  return (
    <>
      <section className="panel stack">
        <div className="line">
          <div className="actions">
            <ShieldCheck size={20} />
            <h2>
              {state
                ? roles.join(" · ") || (state.setup ? "Setup authority" : "Participant")
                : "Wallet access"}
            </h2>
          </div>
          <button disabled={disabled} className="text-button" onClick={() => reload()}>
            <RefreshCw size={14} /> Refresh permissions
          </button>
        </div>
        <p className="muted">
          Switch accounts in Phantom to change roles. If Phantom disconnects, reconnect the selected account.
          Each signer pays their own Devnet SOL fees and rent.
        </p>
        {busy && <p role="status">{busy}</p>}
        {error && (
          <p role="alert" className="notice error">
            {error}
          </p>
        )}
        {receipt && (
          <div className="notice">Last transaction · check confirmation {explorer(receipt, true)}</div>
        )}
        {!supported && (
          <p className="notice error">
            Enable Solana Devnet and transaction signing in Phantom before continuing.
          </p>
        )}
        {state && !state.cfg && (
          <div className="notice">
            {state.setup
              ? "Protocol setup is required once. The 72-hour owner window is permanent. This wallet will be admin, treasury and buyback recipient."
              : "Waiting for the upgrade authority to initialize LabelVault on Devnet. Refresh after setup."}
          </div>
        )}
        {state?.setup && (
          <div>
            <button
              className="button primary"
              disabled={disabled || !supported}
              onClick={() => simulate({ kind: "setup" })}
            >
              Preview 72-hour setup
            </button>
          </div>
        )}
        {state?.cfg && (
          <div className="line">
            <span className="muted">
              Review up to 72h · Owner veto {Number(state.cfg.approvalWindowSecs) / 3600}h
            </span>
            <span className="actions">Admin {explorer(state.cfg.admin)}</span>
          </div>
        )}
      </section>
      {(state?.cfg || data) && (
        <fieldset className="stack" disabled={disabled}>
          <div className="panel form stack">
            <div className="line">
              <h2>Campaign files</h2>
              {data && (
                <button className="text-button" onClick={() => select()}>
                  New campaign
                </button>
              )}
            </div>
            <p className="muted">
              Use test data only. This browser shares prompts and plaintext answers between accounts. For
              another device, exchange the latest campaign file privately. Answer fingerprints are verified
              on-chain. Only import prompts from a trusted source.
            </p>
            <div className="wv-pair">
              <label>
                Saved in this browser
                <select
                  value={data?.campaign ?? ""}
                  onChange={(e) => {
                    const id = e.target.value;
                    if (!id) return select();
                    try {
                      select(dataset(JSON.parse(localStorage.getItem(prefix + id)!)));
                    } catch (err) {
                      setError(errorText(err));
                    }
                  }}
                >
                  <option value="">New campaign</option>
                  {saved.map((id) => (
                    <option key={id} value={id}>
                      {shortAddress(id, 9, 8)}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                Import campaign file
                <input
                  type="file"
                  accept=".json"
                  onChange={(e) => {
                    const f = e.target.files?.[0];
                    e.target.value = "";
                    if (f) void execute("Checking file…", () => openFile(f, true));
                  }}
                />
              </label>
            </div>
            {data && (
              <div className="line">
                {" "}
                {explorer(data.campaign)}{" "}
                {work && (
                  <button
                    className="text-button"
                    onClick={() =>
                      download(
                        "labelvault-" + data.campaign + ".json",
                        JSON.stringify({ ...data, answers: work.answers }),
                      )
                    }
                  >
                    Download campaign file
                  </button>
                )}
              </div>
            )}
          </div>
          {state && (
            <fieldset disabled={!supported} className="stack">
              {state.cfg && !data && (
                <section className="panel form stack">
                  <h2>Fund a campaign</h2>
                  <p>
                    Use the three support tickets or choose 1–3 prompts. Each task rewards 2 TEST. Funding
                    issues a fresh six-decimal Devnet token and deposits {prompts.length * 5} TEST into
                    escrow. Your existing TEST balance stays untouched.
                  </p>
                  <label>
                    Dataset · CSV or JSONL with a prompt field
                    <input
                      type="file"
                      accept=".csv,.jsonl"
                      onChange={(e) => {
                        const f = e.target.files?.[0];
                        e.target.value = "";
                        if (f) void execute("Reading dataset…", () => openFile(f));
                      }}
                    />
                  </label>
                  {prompts.map((p, i) => (
                    <p key={i} className="muted">
                      {i + 1}. {p}
                    </p>
                  ))}
                  <button className="button primary" onClick={() => simulate({ kind: "fund", prompts })}>
                    Preview funding · {prompts.length * 5} TEST
                  </button>
                </section>
              )}
              {(state.admin || work?.owner) && (
                <div className="wv-pair">
                  {work?.owner && <Access kind="trainer" simulate={simulate} />}
                  {state.admin && <Access kind="reviewer" simulate={simulate} />}
                </div>
              )}
              {data && work && (
                <section className="panel stack form" key={work.key + index}>
                  <div className="line">
                    <h2>Campaign tasks</h2>
                    <span className="actions">Owner {explorer(work.campaign.owner)}</span>
                  </div>
                  <div className="actions">
                    {data.prompts.map((_, i) => (
                      <button
                        className={i === index ? "button primary" : "button outline"}
                        key={i}
                        onClick={() => reload(data, i)}
                      >
                        Task {i + 1}
                      </button>
                    ))}
                  </div>
                  <p className="eyebrow">
                    {status} · {units(work.campaign.reward)} labeller reward
                  </p>
                  <h3>{data.prompts[index]}</h3>
                  {!sub && work.open && !work.canSubmit && (
                    <p>Waiting for an approved labeller to submit this task.</p>
                  )}
                  {work.canSubmit && (
                    <TextAction label="Submit label" submit={(text) => simulate({ kind: "answer", text })} />
                  )}
                  {sub && (
                    <>
                      <div className="line">
                        <span className="actions">Labeller {explorer(sub.trainer)}</span>
                        <span>
                          {sub.approvals} approvals · {sub.rejections} rejections
                        </span>
                      </div>
                      <p className="muted">Answer fingerprint · {hex(sub.answerHash)}</p>
                      {answer ? (
                        <p className="notice">
                          <CheckCircle2 size={16} /> {answer}
                        </p>
                      ) : (
                        <p>
                          Import the labeller’s latest campaign file to verify the answer before reviewing.
                        </p>
                      )}
                      {(sub.status === Status.Accepted || sub.status === Status.AwaitingReview) && (
                        <p>
                          {sub.status === Status.Accepted ? "Owner veto" : "Review"} deadline ·{" "}
                          {new Date(Number(sub.windowEnd) * 1000).toLocaleString()}
                        </p>
                      )}
                      {work.review && (
                        <p>
                          Your vote · {work.review.approve ? "Approved" : "Rejected"} · {work.review.rating}/5{" "}
                          {work.review.feeClaimed && "· Fee claimed"}
                        </p>
                      )}
                      {sub.status === Status.AwaitingReview &&
                        (expired ? (
                          <button className="button outline" onClick={() => simulate({ kind: "expire" })}>
                            Preview expiry
                          </button>
                        ) : work.canReview ? (
                          <TextAction
                            label="Submit review"
                            review
                            submit={(text, f) =>
                              simulate({
                                kind: "review",
                                text,
                                approve: f.get("vote") === "yes",
                                rating: Number(f.get("rating")),
                              })
                            }
                          />
                        ) : (
                          <p className="muted">
                            Two matching votes decide the verdict. A split requires another reviewer. Owners
                            and authors cannot vote on their own tasks.
                          </p>
                        ))}
                      {sub.status === Status.Accepted &&
                        (expired ? (
                          <button className="button primary" onClick={() => simulate({ kind: "settle" })}>
                            Preview settlement
                          </button>
                        ) : (
                          work.owner && (
                            <TextAction
                              label="Veto submission"
                              submit={(text) => simulate({ kind: "veto", text })}
                            />
                          )
                        ))}
                      {work.canClaim && (
                        <button className="button primary" onClick={() => simulate({ kind: "claim" })}>
                          Preview claim · {units(work.campaign.reviewFee)}
                        </button>
                      )}
                    </>
                  )}
                  {work.owner && (
                    <div className="actions">
                      {work.subs.some((s, i) => s?.status === Status.Settled && work.answers[i]) && (
                        <button className="button primary" onClick={exportSettled}>
                          Export verified settled JSONL
                        </button>
                      )}
                      {work.campaign.released > 0n && (
                        <button className="button outline" onClick={() => simulate({ kind: "withdraw" })}>
                          Withdraw {units(work.campaign.released)}
                        </button>
                      )}
                      {work.open && (
                        <button className="button outline" onClick={() => simulate({ kind: "close" })}>
                          Preview closure
                        </button>
                      )}
                    </div>
                  )}
                </section>
              )}
            </fieldset>
          )}
        </fieldset>
      )}
      <dialog
        ref={dialog}
        className="modal"
        onCancel={() => setPrepared(undefined)}
        aria-label="Transaction preview"
      >
        {prepared && (
          <section className="stack">
            <p className="eyebrow">DEVNET · SIMULATION PASSED</p>
            <h2>{prepared.p.plan.title}</h2>
            {prepared.p.plan.description.map((line, i) => (
              <p key={i}>{line}</p>
            ))}
            <p>Signer and fee payer · {actor}</p>
            <p>
              Fee {sol(prepared.p.fee)} ·{" "}
              {prepared.p.debit === null
                ? "Rent not estimated"
                : "Net wallet debit including rent " + sol(prepared.p.debit)}
            </p>
            <div className="actions">
              <button className="button outline" onClick={() => setPrepared(undefined)}>
                Cancel
              </button>
              <button
                className="button primary"
                disabled={!!busy}
                onClick={() => void execute("Waiting for Phantom…", sign)}
              >
                Sign in Phantom
              </button>
            </div>
          </section>
        )}
      </dialog>
    </>
  );
}
function Access({ kind, simulate }: { kind: "trainer" | "reviewer"; simulate: (r: Request) => void }) {
  const [target, setTarget] = useState("");
  return (
    <section className="panel form stack">
      <h2>{kind === "trainer" ? "Labeller access" : "Reviewer access"}</h2>
      <p className="muted">
        {kind === "trainer" ? "Organization · this campaign only" : "Admin · all campaigns"}
      </p>
      <label>
        Solana wallet address
        <input
          value={target}
          placeholder="Paste a public address"
          onChange={(e) => setTarget(e.target.value)}
        />
      </label>
      <div className="actions">
        {[false, true].map((revoke) => (
          <button
            key={String(revoke)}
            disabled={!target.trim()}
            className={revoke ? "button outline" : "button primary"}
            onClick={() => simulate({ kind, target, revoke })}
          >
            {revoke ? "Revoke" : "Approve"}
          </button>
        ))}
      </div>
    </section>
  );
}
function TextAction({
  label,
  review,
  submit,
}: {
  label: string;
  review?: boolean;
  submit: (text: string, form: FormData) => void;
}) {
  function send(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    submit(String(form.get("text")), form);
  }
  return (
    <form className="stack form" onSubmit={send}>
      {review && (
        <div className="wv-pair">
          <label>
            Verdict
            <select required name="vote" defaultValue="">
              <option disabled value="">
                Choose verdict
              </option>
              <option value="yes">Approve</option>
              <option value="no">Reject</option>
            </select>
          </label>
          <label>
            Rating out of 5<input type="number" required name="rating" min="1" max="5" />
          </label>
        </div>
      )}
      <label>
        {review ? "Review note" : label === "Submit label" ? "Your answer" : "Veto reason"}
        <textarea required maxLength={8000} name="text" rows={3} />
      </label>
      <button className="button primary">Preview · {label}</button>
    </form>
  );
}
