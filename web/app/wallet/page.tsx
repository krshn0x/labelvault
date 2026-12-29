"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { active, errorText, usePhantom } from "@/components/labelvault/phantom-session";
import { address } from "@solana/kit";
import { ArrowLeft, CheckCircle2, RefreshCw, ShieldCheck, Wallet, ExternalLink } from "lucide-react";
import {
  type Account,
  type WalletConnection,
  shortAddress,
} from "@/components/labelvault/types";
import { DEVNET_CHAIN, DEVNET_RPC, hex, rpcFor } from "@/shared/chain";
import { SubmissionStatus as Status } from "@/shared/generated";
import { FundCampaign } from "@/components/labelvault/fund-campaign";
import { verifyDevnetRpc } from "@/shared/network";
import { authority, sol, units, WRAPPED_SOL } from "@/shared/wallet-funding";
import { preview, signAndSend, confirm, type Preview } from "@/shared/live-signing";
import { dataset, propose, readRoles, type Roles, type Dataset, type Request } from "@/shared/wallet-roles";
import "./wallet.css";

const rpc = rpcFor(DEVNET_RPC);
const prefix = "labelvault:wallet:v1:";
function remaining(deadline: bigint, now: number) {
  const seconds = Math.max(0, Number(deadline) - now);
  if (!seconds) return "Window closed";
  return (
    Math.floor(seconds / 3600) +
    "h " +
    Math.floor((seconds % 3600) / 60) +
    "m " +
    (seconds % 60) +
    "s remaining"
  );
}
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
export default function WalletPage() {
  const { wallet, message, connecting, connect, cancel, disconnect } = usePhantom();
  return (
    <div className="wv">
      <header className="header">
        <div className="header-inner">
          <Link href="/" className="text-button">
            <ArrowLeft size={16} /> LabelVault
          </Link>
          <div className="header-controls">
            <span className="network">
              <i />
              Devnet
            </span>
            {wallet ? (
              <button className="button outline" onClick={disconnect}>
                Disconnect
              </button>
            ) : (
              <button className="button primary" disabled={connecting} onClick={connect}>
                <Wallet size={16} /> {connecting ? "Check Phantom…" : "Connect wallet"}
              </button>
            )}
          </div>
        </div>
      </header>
      <main className="stack">
        <div className="line">
          <div>
            <p className="eyebrow">LABELVAULT / SOLANA DEVNET</p>
            <h1>Campaign workspace</h1>
          </div>
          {wallet && (
            <div className="actions">
              <Wallet size={17} /> <span>Connected Phantom</span>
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
              Connect the organization, labeller or reviewer wallet. LabelVault checks its permissions on
              Solana Devnet.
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
                <button className="button outline" onClick={cancel}>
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
  const [confirmed, setConfirmed] = useState(false);
  const feedback = useRef<HTMLDivElement>(null);
  const [prepared, setPrepared] = useState<{ p: Preview; save?: Dataset; request: Request }>();
  const [revision, refresh] = useState(0);
  const [now, setNow] = useState(0);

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
        // A creation link opens a fresh form once. Keep the last campaign for returning participants.
        if (new URLSearchParams(window.location.search).get("new") === "1") {
          window.history.replaceState(null, "", "/wallet");
          return;
        }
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
    if (error || busy === "Waiting for Phantom…" || busy === "Confirming on Devnet…")
      feedback.current?.scrollIntoView({ block: "nearest" });
  }, [error, busy]);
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
  async function openFile(file: File) {
    if (file.size > 12_100_000) throw Error("Select a campaign JSON under 12 MB.");
    const text = await file.text();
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
      setPrepared({ p, save, request });
    });
  }
  async function sign() {
    if (!prepared || !signing) return;
    const { p, save } = prepared;
    setReceipt("");
    setConfirmed(false);
    setPrepared(undefined);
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
        return result.signedTransaction;
      },
      (signature) => {
        assertActive();
        // Keep the plaintext available even if the RPC times out after submission.
        if (save) {
          localStorage.setItem(prefix + save.campaign, JSON.stringify(save));
          setSaved((s) => [save.campaign, ...s.filter((k) => k !== save.campaign)]);
        }
        setReceipt(signature);
        setBusy("Confirming on Devnet…");
      },
      async () => {
        await verifyDevnetRpc(rpc);
        assertActive();
      },
      ({ fee, debit }) => {
        assertActive();
        const change = debit === null ? "Net wallet change unavailable" :
          debit < 0n ? "Net wallet credit " + sol(-debit) : "Total wallet debit " + sol(debit);
        return window.confirm([
          p.plan.title + " · Solana Devnet",
          "Phantom increased the network fee from " + sol(p.fee) + " to " + sol(fee) + ".",
          change + " including fees.",
          "Fee payer " + actor,
          ...p.plan.description,
          "Send this signed transaction with the updated fee?",
        ].join("\n\n"));
      },
    );
    await confirm(rpc, sig);
    if (!alive.current) return;
    setConfirmed(true);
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
  const previewStale = !!prepared && now * 1000 - prepared.p.created > 48000;
  const sub = work?.sub,
    answer = work?.answers[index],
    expired = !!sub && now >= Number(sub.windowEnd);
  const amount = (value: bigint) => work?.campaign.mint === WRAPPED_SOL ? sol(value) : units(value, work!.decimals);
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
          Your wallet can own, label and review across different campaigns. Each campaign needs
          separate wallets for its owner, labellers and reviewers.
        </p>
        <div className="wv-feedback" ref={feedback}>
          {busy && (
            <p className="notice" role="status">
              {busy}
              {busy === "Waiting for Phantom…" &&
                " Open the Phantom extension in Chrome if its window is hidden."}
            </p>
          )}
          {error && (
            <p role="alert" className="notice error">
              {error}
            </p>
          )}
          {receipt && (
            <div className="notice" role="status">
              {confirmed ? "Confirmed on Devnet" : "Check transaction status before retrying"}{" "}
              {explorer(receipt, true)}
            </div>
          )}
        </div>
        {!supported && (
          <p className="notice error">
            Enable Solana Devnet and transaction signing in Phantom before continuing.
          </p>
        )}
        {state && !state.cfg && !state.setup && (
          <div className="notice" role="status">
            <span>
              Your wallet is connected. You can prepare a campaign now. After the administrator activates
              funding on Devnet, select <strong>Refresh permissions</strong>.
            </span>
          </div>
        )}
        {state && !state.cfg && state.setup && (
          <section className="wv-setup stack">
            <p className="eyebrow">STEP 1 OF 3 · ONE-TIME SETUP</p>
            <h2>Set up campaign funding</h2>
            <p>
              Campaign funding unlocks after the setup transaction confirms. The owner has 72 hours to veto an
              accepted answer. This setting applies to all campaigns and cannot be changed.
            </p>
            <div className="line">
              <span>Setup authority</span>
              {explorer(authority)}
            </div>
            <p className="muted">
              This wallet becomes the admin and receives treasury and buyback shares. Preview the fee,
              then choose <strong>Sign in Phantom</strong> and confirm in the extension. Connecting alone
              does not activate the program.
            </p>
            <div>
              <button
                className="button primary"
                disabled={disabled || !supported}
                onClick={() => simulate({ kind: "setup" })}
              >
                Review setup
              </button>
            </div>
            <ol className="wv-steps">
              <li>
                <strong>2 · Fund a campaign</strong>Upload a dataset, set a reward in Devnet SOL and review
                the escrow deposit in Phantom.
              </li>
              <li>
                <strong>3 · Approve participants</strong>Approve the labeller and two reviewer wallets. Switch
                accounts to sign each action.
              </li>
            </ol>
          </section>
        )}
        {state?.cfg && (
          <div className="line">
            <span className="muted">Active · 72h review · 72h owner veto</span>
            {!data && <a className="text-button" href="#campaign-files">Open an existing campaign</a>}
          </div>
        )}
      </section>
      {!data && (
        <fieldset disabled={disabled} className="stack">
          <FundCampaign
            actor={actor}
            rpc={rpc}
            onReview={simulate}
            fundingReady={!!state?.cfg && !!supported}
          />
        </fieldset>
      )}
      {(state?.cfg || data) && (
        <fieldset className="stack" disabled={disabled}>
          <div className="panel form stack">
            <div className="line">
              <h2 id="campaign-files">Campaign files</h2>
              {data && (
                <button className="text-button" onClick={() => select()}>
                  Create campaign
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
                  <option value="">
                    Select a campaign
                  </option>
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
                    if (f) void execute("Checking file…", () => openFile(f));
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
              {state.reviewer && !data && (
                <p className="notice">
                  Open the latest campaign file from the labeller to review submitted answers.
                  Campaigns you own or label are excluded.
                </p>
              )}
              {work && (state.admin || work.owner) && (
                <div className="wv-pair">
                  {work?.owner && <Access kind="trainer" simulate={simulate} />}
                  {state.admin && <Access kind="reviewer" simulate={simulate} />}
                </div>
              )}
              {data && work && (
                <section className="panel stack form" key={work.key + index}>
                  <div className="line">
                    <h2>{data.name}</h2>
                    <span className="actions">Owner {explorer(work.campaign.owner)}</span>
                  </div>
                  <div className="line">
                    <span className="actions">{work.campaign.mint === WRAPPED_SOL ? "Devnet SOL · wrapped in escrow" : <>Token mint {explorer(work.campaign.mint)}</>}</span>
                    <span className="muted">
                      {work.campaign.submittedCount} of {work.campaign.taskCount} tasks submitted
                    </span>
                  </div>
                  {!work.owner && !work.trainer && !state.reviewer && !work.subs.some(item => item?.trainer === actor) && (
                    <div className="notice">
                      <span>
                        To label, ask the campaign owner to approve your address. To review, ask the program
                        administrator {state.cfg && explorer(state.cfg.admin)} for access. Refresh permissions after approval.
                      </span>
                    </div>
                  )}
                  <div className="actions wv-tasks">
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
                    {status} · {amount(work.campaign.reward)} labeller reward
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
                      {work.owner && sub.status === Status.Accepted && answer ? (
                        <p className="notice">
                          Answer preview ·{" "}
                          {answer.slice(0, Math.max(1, Math.min(180, Math.floor(answer.length / 3))))}…
                        </p>
                      ) : sub.trainer !== actor &&
                        !state.reviewer &&
                        !(work.owner && sub.status === Status.Settled) ? (
                        <p className="muted">
                          The full answer is visible to the author, authorized reviewers and the owner after
                          settlement.
                        </p>
                      ) : answer ? (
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
                          {new Date(Number(sub.windowEnd) * 1000).toLocaleString()} ·{" "}
                          <strong>{remaining(sub.windowEnd, now)}</strong>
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
                          Preview claim · {amount(work.campaign.reviewFee)}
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
                          Withdraw {amount(work.campaign.released)}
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
                ? "Net wallet change unavailable"
                : prepared.p.debit < 0n
                  ? "Net wallet credit " + sol(-prepared.p.debit)
                  : "Total debit including fees and rent " + sol(prepared.p.debit)}
            </p>
            <p className="muted">
              This preview has not submitted anything. Sign and confirm in Phantom to continue.
            </p>
            <div className="actions">
              <button className="button outline" onClick={() => setPrepared(undefined)}>
                Cancel
              </button>
              <button
                className="button primary"
                disabled={!!busy}
                onClick={() => {
                  if (previewStale) {
                    setPrepared(undefined);
                    simulate(prepared.request);
                    return;
                  }
                  void execute("Waiting for Phantom…", sign);
                }}
              >
                {previewStale
                  ? "Refresh expired preview"
                  : prepared.request.kind === "fund"
                    ? "Fund campaign in Phantom"
                    : "Sign in Phantom"}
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
      <h2>{kind === "trainer" ? "Authorize labeller" : "Authorize reviewers"}</h2>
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
