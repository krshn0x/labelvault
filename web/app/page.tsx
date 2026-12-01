"use client";

import { getWallets } from "@wallet-standard/app";
import { useEffect, useState, type FormEvent } from "react";
import { ArrowDownLeft, ArrowLeft, ArrowRight, ArrowUpRight, Check, ChevronRight, CircleHelp,
  Clock3, FileText, Fingerprint, Layers3, LockKeyhole, RefreshCw, ShieldCheck, Wallet, X } from "lucide-react";
import { CampaignStatus, SubmissionStatus } from "@/shared/generated/types";
import type { DatasetIssue } from "@/shared/dataset";

type Provider = ReturnType<ReturnType<typeof getWallets>["get"]>[number];
type Account = Provider["accounts"][number];
type WalletConnection = { provider: Provider; account: Account };
type Draft = { id: string; kind: string; campaign: string; taskIndex: number | null };
type CampaignTile = { address: string; title: string; owner: string };
type Task = {
  key: string; status: SubmissionStatus; windowEnd: string; trainer: string; fingerprint: string;
  visible: { text: string; level: "full" | "preview" } | null; canReview: boolean; canClaim: boolean;
  claimed: boolean; notes: { body: string; approve: boolean; rating: number }[]; reason: string | null;
};
type Detail = CampaignTile & {
  status: CampaignStatus; mint: string; taskCount: number; submittedCount: number; reward: string;
  price: string; reviewFee: string; treasuryShare: string; buybackShare: string; released: string; vault: string | null;
  prompts: string[]; statuses: { key: string; status: SubmissionStatus | null; self: boolean }[];
  progress: { unsubmitted: number; awaitingReview: number; accepted: number; rejectedByReviewers: number;
    rejectedByOrganization: number; settled: number };
  task: Task | null; nextReview: number | null;
};
type Config = {
  admin: string; treasuryWallet: string; buybackWallet: string; approvalWindowSecs: string;
  trainerBps: number; reviewerBps: number; treasuryBps: number; buybackBps: number;
};
type State = {
  program: string; mint: string | null; wallet: string | null; admin?: boolean; reviewer?: boolean;
  campaigns?: CampaignTile[]; detail?: Detail | null; drafts?: Draft[]; config?: Config | null;
  pendingRequests?: { wallet: string }[];
};

const explorer = (path: string) => `https://explorer.solana.com/${path}?cluster=devnet`;
const short = (text: string) => `${text.slice(0, 5)}…${text.slice(-5)}`;
const units = (value: string | bigint | null) => value === null ? "—" : BigInt(value).toLocaleString("en");
const states = ["Awaiting review", "Accepted", "Reviewer rejection", "Owner rejection", "Settled"];
const chain = "solana:devnet";
const b64 = (data: Uint8Array) => btoa(String.fromCharCode(...data));
const unb64 = (data: string) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
const encode = new TextEncoder();
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
const errorMessage = (error: unknown) => error instanceof Error ? error.message : "Something went wrong";
class ApiError extends Error {
  constructor(public status: number, message: string, public issues?: DatasetIssue[]) { super(message); }
}
async function request<T>(body?: Record<string, unknown>, query = ""): Promise<T> {
  const result = await fetch(`/api/vault${query}`, body ? {
    method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body),
    cache: "no-store",
  } : { cache: "no-store" });
  const json = await result.json() as { error?: string; issues?: DatasetIssue[] };
  if (!result.ok) throw new ApiError(result.status, json.error ?? "Request failed", json.issues);
  return json as T;
}

function Status({ status }: { status: SubmissionStatus | null }) {
  return <span className={`status status-${status ?? "open"}`}><i />{status === null ? "Open task" : states[status]}</span>;
}

function Address({ value, label }: { value: string; label?: string }) {
  return <a className="address" href={explorer(`address/${value}`)} target="_blank" rel="noreferrer"
    title={value}>{label ?? short(value)}<ArrowUpRight size={13} /></a>;
}

function value(event: FormEvent<HTMLFormElement>, name: string) {
  return String(new FormData(event.currentTarget).get(name) ?? "");
}

type FundingQuote = { taskCount: number; pricePerTask: string; totalDeposit: string; reviewFee: string;
  treasuryShare: string; buybackShare: string };

function CampaignForm({ mint, config, busy, onSubmit }: {
  mint: string | null; config: Config | null | undefined; busy: boolean; onSubmit: (payload: Record<string, unknown>) => void;
}) {
  const [reward, setReward] = useState("1000000");
  const [prompts, setPrompts] = useState("");
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<{ payload: Record<string, unknown>; quote: FundingQuote } | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [importError, setImportError] = useState<{ message: string; issues?: DatasetIssue[] } | null>(null);
  const split = prompts.split("\n").map(line => line.trim()).filter(Boolean);
  const price = config && /^\d{1,20}$/.test(reward) ?
    (BigInt(reward) * 10_000n + BigInt(config.trainerBps) - 1n) / BigInt(config.trainerBps) : null;
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (preview) { onSubmit(preview.payload); return; }
    const random = crypto.getRandomValues(new Uint32Array(2));
    const campaignId = ((BigInt(random[0]) << 32n) + BigInt(random[1])).toString();
    const campaign = { kind: "campaign", campaignId, title: value(event, "title"), mint: value(event, "mint"), reward };
    if (!file) { onSubmit({ ...campaign, prompts: split }); return; }
    setQuoting(true);
    setImportError(null);
    try {
      const extension = file.name.split(".").pop()?.toLowerCase();
      if (extension !== "csv" && extension !== "jsonl") throw new Error("Choose a CSV or JSONL file");
      if (file.size > 450_000) throw new Error("The dataset file is too large");
      const payload = { ...campaign, dataset: { format: extension, text: await file.text() } };
      const quote = await request<FundingQuote>({ op: "previewCampaign", payload });
      setPreview({ payload, quote });
    } catch (error) {
      setImportError({ message: errorMessage(error), issues: error instanceof ApiError ? error.issues : undefined });
    } finally {
      setQuoting(false);
    }
  }
  const editingDisabled = busy || quoting;
  return <form onSubmit={event => void submit(event)} onChange={() => { setPreview(null); setImportError(null); }} className="form stack">
    <label>Campaign name<input name="title" disabled={editingDisabled} required maxLength={90} placeholder="Product sentiment labelling" /></label>
    <label>Classic SPL mint<input name="mint" disabled={editingDisabled} required defaultValue={mint ?? ""} placeholder="Token mint address" /></label>
    <label>Trainer reward per task · base units<input disabled={editingDisabled} required inputMode="numeric" pattern="[0-9]{1,20}" value={reward} onChange={e => setReward(e.target.value)} /></label>
    <label>Import a dataset · CSV or JSONL<input type="file" accept=".csv,.jsonl" disabled={editingDisabled}
      onChange={event => setFile(event.target.files?.[0] ?? null)} /></label>
    {file ? <p className="muted">Use a <code>prompt</code> column in CSV or a <code>prompt</code> field on each JSONL line.</p> :
      <label>Task prompts · one per line<textarea disabled={editingDisabled} required rows={5} value={prompts}
        onChange={e => setPrompts(e.target.value)} placeholder="Classify the sentiment in this product review…" /></label>}
    {importError && <div role="alert"><p>{importError.message}</p>{!!importError.issues?.length &&
      <ul>{importError.issues.map(issue => <li key={`${issue.line}-${issue.message}`}>Line {issue.line} · {issue.message}</li>)}</ul>}</div>}
    {preview && <div className="calculation" aria-live="polite">
      <div><span>Price per task</span><strong>{units(preview.quote.pricePerTask)}</strong></div>
      <div><span>Review fee</span><strong>{units(preview.quote.reviewFee)}</strong></div>
      <div><span>Treasury / buyback</span><strong>{units(preview.quote.treasuryShare)} / {units(preview.quote.buybackShare)}</strong></div>
      <div><span>Deposit · {preview.quote.taskCount} tasks · base units</span><strong>{units(preview.quote.totalDeposit)}</strong></div>
    </div>}
    {!file && price !== null && config && <div className="calculation">
      <div><span>Price per task</span><strong>{units(price)}</strong></div>
      <div><span>Review fee</span><strong>{units(price * BigInt(config.reviewerBps) / 30_000n)}</strong></div>
      <div><span>Treasury / buyback</span><strong>{units(price * BigInt(config.treasuryBps) / 10_000n)} / {units(price * BigInt(config.buybackBps) / 10_000n)}</strong></div>
      <div><span>Deposit · {split.length} tasks</span><strong>{units(BigInt(split.length) * price)}</strong></div>
    </div>}
    <button className="button primary" disabled={editingDisabled || !config || price === null || price === 0n ||
      (!file && (split.length === 0 || split.length > 200))}>
      {quoting ? "Checking dataset…" : file && !preview ? "Preview funding" : "Fund campaign"} <ArrowRight size={16} />
    </button>
  </form>;
}

export default function Home() {
  const [providers, setProviders] = useState<readonly Provider[]>([]);
  const [connected, setConnected] = useState<WalletConnection | null>(null);
  const [picker, setPicker] = useState(false);
  const [state, setState] = useState<State | null>(null);
  const [mode, setMode] = useState("Campaigns");
  const [selection, setSelection] = useState<string | null>(null);
  const [task, setTask] = useState<number | null>(null);
  const [create, setCreate] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ message: string; signature?: string; error?: boolean } | null>(null);
  const [now, setNow] = useState(0);
  async function refresh(campaign = selection, index = task) {
    const params = new URLSearchParams();
    if (campaign) params.set("campaign", campaign);
    if (campaign && index !== null) params.set("task", String(index));
    try {
      const data = await request<State>(undefined, `?${params}`);
      setState(data);
      return data;
    } catch (error) {
      setState(previous => previous ? { program: previous.program, mint: previous.mint, wallet: null } : null);
      throw error;
    }
  }
  useEffect(() => {
    const registry = getWallets();
    const update = () => setProviders(registry.get().filter(provider =>
      provider.features["standard:connect"] && provider.features["solana:signMessage"] &&
      provider.features["solana:signAndSendTransaction"]));
    update();
    const removeRegister = registry.on("register", update);
    const removeUnregister = registry.on("unregister", update);
    void refresh(null, null).catch(error => setNotice({ message: errorMessage(error), error: true }));
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 15_000);
    return () => { removeRegister(); removeUnregister(); window.clearInterval(timer); };
    // The initial request has no campaign or task selection.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    if (!connected) return;
    const events = connected.provider.features["standard:events"] as {
      on?: (event: "change", listener: (event: { accounts?: readonly Account[] }) => void) => () => void;
    } | undefined;
    return events?.on?.("change", ({ accounts }) => {
      if (accounts && !accounts.some(account => account.address === connected.account.address)) {
        setConnected(null);
        setState(previous => previous ? { program: previous.program, mint: previous.mint, wallet: null } : null);
        void request({ op: "signOut" }).catch(() => {});
      }
    });
  }, [connected]);

  async function run(fn: () => Promise<void>) {
    setBusy(true);
    setNotice(null);
    try { await fn(); }
    catch (error) { setNotice({ message: errorMessage(error), error: true }); }
    finally { setBusy(false); }
  }
  async function connect(provider: Provider) {
    await run(async () => {
      const feature = provider.features["standard:connect"] as { connect: () => Promise<{ accounts: readonly Account[] }> };
      const { accounts } = await feature.connect();
      const account = accounts.find(item => item.chains.includes(chain));
      if (!account) throw new Error("Enable Solana devnet in your wallet, then reconnect.");
      const { id, message } = await request<{ id: string; message: string }>({ op: "challenge", wallet: account.address });
      const signing = provider.features["solana:signMessage"] as {
        signMessage: (input: { account: Account; message: Uint8Array }) => Promise<readonly { signature: Uint8Array }[]>;
      };
      const [signed] = await signing.signMessage({ account, message: encode.encode(message) });
      await request({ op: "signIn", id, signature: b64(signed.signature) });
      setConnected({ provider, account });
      setPicker(false);
      await refresh(null, null);
      setSelection(null);
      setTask(null);
    });
  }

  async function confirmDraft(id: string, retries = 1) {
    for (let attempt = 0; attempt < retries; attempt++) {
      try { await request({ op: "publish", id }); return true; }
      catch (error) {
        if (!(error instanceof ApiError) || (error.status !== 409 && error.status !== 503)) throw error;
        if (attempt + 1 < retries) await sleep(2_500);
      }
    }
    return false;
  }

  async function sign(action: Record<string, unknown>, draft?: string) {
    if (!connected || connected.account.address !== state?.wallet) {
      setPicker(true);
      throw new Error("Connect the wallet for this session to sign.");
    }
    const sending = connected.provider.features["solana:signAndSendTransaction"] as {
      supportedTransactionVersions: readonly (number | string)[];
      signAndSendTransaction: (input: { account: Account; chain: string; transaction: Uint8Array;
        options: { preflightCommitment: "confirmed" } }) => Promise<readonly { signature: Uint8Array }[]>;
    };
    const version = sending.supportedTransactionVersions.includes(1) ? 1 : 0;
    if (!sending.supportedTransactionVersions.includes(version)) throw new Error("Use a wallet that supports Solana v0 or v1 transactions.");
    const { transaction } = await request<{ transaction: string }>({ op: "build", action, version });
    const [tx] = await sending.signAndSendTransaction({ account: connected.account, chain, transaction: unb64(transaction),
      options: { preflightCommitment: "confirmed" } });
    const { getBase58Decoder } = await import("@solana/kit");
    const signature = getBase58Decoder().decode(tx.signature);
    setNotice({ message: draft ? "Sent. Waiting for on-chain finality…" : "Transaction submitted. Refresh after finality.", signature });
    const finalized = draft ? await confirmDraft(draft, 9) : false;
    if (draft) setNotice({ message: finalized ? "Content confirmed and published." : "The draft is saved. Retry confirmation after finality.", signature });
    await refresh();
  }

  function submitDraft(payload: Record<string, unknown>) {
    void run(async () => {
      if (!connected || connected.account.address !== state?.wallet) {
        setPicker(true);
        throw new Error("Connect the wallet for this session to sign.");
      }
      const { id } = await request<{ id: string }>({ op: "stage", payload });
      try { await sign({ kind: "draft", id }, id); }
      catch (error) { await refresh(); throw error; }
      if (payload.kind === "campaign") setCreate(false);
    });
  }

  function transact(kind: string, extra: Record<string, unknown> = {}) {
    void run(() => sign({ kind, ...extra }));
  }

  function select(campaign: string | null, index: number | null = null) {
    setSelection(campaign);
    setTask(index);
    setCreate(false);
    void run(async () => { await refresh(campaign, index); });
  }

  function changeMode(tab: string) {
    setMode(tab);
    select(null);
  }

  async function signOut() {
    await run(async () => {
      setConnected(null);
      setState(previous => previous ? { program: previous.program, mint: previous.mint, wallet: null } : null);
      await request({ op: "signOut" });
      setMode("Campaigns");
      setSelection(null);
      setTask(null);
      setCreate(false);
      await refresh(null, null);
    });
  }

  const detail = state?.detail;
  const current = detail?.task;
  const owner = detail?.owner === state?.wallet;
  const end = Number(current?.windowEnd ?? 0) * 1_000;
  const windowOpen = end > now;
  const tabs = ["Campaigns", "My campaigns", "Review desk", "Administration"];
  const list = state?.campaigns?.filter(item => mode !== "My campaigns" || item.owner === state.wallet) ?? [];
  const context = detail ? { campaign: detail.address, taskIndex: task } : {};

  return <>
    <header className="header">
      <div className="header-inner">
        <button className="brand" onClick={() => changeMode("Campaigns")} aria-label="LabelVault home">
          <img src="/vault.svg" alt="" width="39" height="39" /> <span>LabelVault</span>
        </button>
        <div className="header-controls"><span className="network"><i /> Solana devnet</span>
          {state?.wallet && <button className="button quiet wallet-id" onClick={() => void signOut()} title="Sign out"><Wallet size={15} /> {short(state.wallet)} <X size={14} /></button>}
          {(!state?.wallet || !connected) && <button className="button primary" onClick={() => setPicker(true)}><Wallet size={16} /> Connect wallet</button>}
        </div>
      </div>
    </header>
    <main className="layout" aria-busy={busy}>
      {notice && <div className={`notice ${notice.error ? "error" : ""}`} role={notice.error ? "alert" : "status"}>
        {notice.error ? <CircleHelp size={17} /> : <Check size={17} />}
        <span>{notice.message}</span>
        {notice.signature && <a href={explorer(`tx/${notice.signature}`)} target="_blank" rel="noreferrer">View transaction <ArrowUpRight size={13} /></a>}
        <button aria-label="Dismiss message" onClick={() => setNotice(null)}><X size={16} /></button>
      </div>}
      {!state?.wallet ? <>
        <section className="hero">
          <div className="hero-copy">
            <p className="eyebrow"><span /> ESCROWED DATA LABELLING</p>
            <h1>Fund the work.<br />Pay on verdict.</h1>
            <p>Run data labelling campaigns with funded tasks, independent reviews, and verifiable payouts on Solana.</p>
            <button className="button primary large" onClick={() => setPicker(true)}>Enter the workspace <ArrowRight size={18} /></button>
          </div>
          <div className="hero-visual" aria-label="Campaign escrow flow">
            <div className="visual-grid" />
            <div className="ledger">
              <div className="ledger-top"><div className="ledger-icon"><Layers3 size={22} /></div><div><span>CAMPAIGN VAULT</span><strong>25.00 <small>test tokens</small></strong></div><i /></div>
              <div className="ledger-line"><LockKeyhole size={15} /> <span>Escrow funded</span><span>10 tasks</span></div>
              <div className="ledger-line"><ShieldCheck size={15} /> <span>Reviewer verdict</span><span>2 matching</span></div>
              <div className="ledger-line"><Clock3 size={15} /> <span>Owner approval window</span><span>72 hours</span></div>
              <div className="ledger-meter"><span /><span /><span /><span /><span /></div>
            </div>
          </div>
        </section>
        <section className="workflow" aria-label="How it works">
          <article><Layers3 /><h2>Fund a campaign</h2><p>Set task prompts and a reward. The full budget goes into escrow before work starts.</p></article>
          <article><Fingerprint /><h2>Submit and review</h2><p>Trainers submit answers off-chain. Approved reviewers record verdicts on-chain.</p></article>
          <article><ArrowDownLeft /><h2>Settle after 72 hours</h2><p>Accepted work can settle when the approval window ends. Reviewers claim matching fees.</p></article>
        </section>
      </> : <>
        <nav className="tabs" aria-label="Workspace views">
          {tabs.map(tab => <button key={tab} className={tab === mode ? "active" : ""} onClick={() => changeMode(tab)}>{tab}</button>)}
          <button className="refresh" aria-label="Refresh confirmed state" onClick={() => void run(async () => { await refresh(); })}><RefreshCw size={17} /></button>
        </nav>
        {mode === "Administration" ? <section className="panel stack">
          <div><p className="eyebrow">PROTOCOL CONFIGURATION</p><h1>Administration</h1></div>
          {state.config ? <>
            <div className="metrics">
              <div><span>Admin wallet</span><Address value={state.config.admin} /></div><div><span>Approval window</span><strong>{Number(state.config.approvalWindowSecs) / 3600} hours</strong></div>
              <div><span>Treasury</span><Address value={state.config.treasuryWallet} /></div><div><span>Buyback</span><Address value={state.config.buybackWallet} /></div>
            </div>
            {state.admin && <>
              <form className="form inline" onSubmit={e => { e.preventDefault(); transact("approve", { reviewer: value(e, "reviewer") }); }}>
                <label>Reviewer wallet<input name="reviewer" required placeholder="Solana wallet address" /></label>
                <button className="button primary" disabled={busy}>Approve reviewer <ShieldCheck size={16} /></button>
              </form>
              <h2>Access requests</h2>
              {state.pendingRequests?.length ? state.pendingRequests.map(item => <div className="row" key={item.wallet}>
                <Address value={item.wallet} /><button className="button outline" disabled={busy} onClick={() => transact("approve", { reviewer: item.wallet })}>Approve</button>
              </div>) : <p className="muted">No pending access requests.</p>}
            </>}
          </> : <form className="form stack" onSubmit={e => { e.preventDefault(); transact("setup", { treasury: value(e, "treasury"), buyback: value(e, "buyback") }); }}>
            <p>Trainer 40% · Reviewer 30% · Treasury 15% · Buyback 15% · 72-hour approval window</p>
            <label>Treasury wallet<input name="treasury" required /></label><label>Buyback wallet<input name="buyback" required /></label>
            <button className="button primary" disabled={busy}>Initialize configuration</button>
          </form>}
        </section> : <>
          {mode === "Review desk" && !state.reviewer ? <section className="panel stack">
            <p className="eyebrow">REVIEWER ACCESS</p><h1>Review desk</h1>
            <p>An administrator must approve this wallet before it can review submissions.</p>
            <button className="button primary" disabled={busy} onClick={() => void run(async () => {
              await request({ op: "requestReviewAccess" }); setNotice({ message: "Reviewer access requested." });
            })}>Request access <ArrowRight size={16} /></button>
          </section> : create ? <section className="panel stack">
            <button className="text-button" onClick={() => setCreate(false)}><ArrowLeft size={16} /> Campaigns</button>
            <h1>Fund a campaign</h1>
            <CampaignForm mint={state.mint} config={state.config} busy={busy} onSubmit={submitDraft} />
          </section> : detail && detail.address === selection ? <>
            <section className="panel campaign-header stack">
              <button className="text-button" onClick={() => select(null)}><ArrowLeft size={16} /> All campaigns</button>
              <div className="line"><div><p className="eyebrow">CAMPAIGN <Address value={detail.address} /></p><h1>{detail.title}</h1></div>
                <span className="status status-open"><i />{detail.status === CampaignStatus.Open ? "Open" : "Closed"}</span></div>
              <div className="metrics">
                <div><span>Escrow balance</span><strong>{units(detail.vault)}</strong></div>
                <div><span>Trainer reward</span><strong>{units(detail.reward)}</strong></div>
                <div><span>Released funds</span><strong>{units(detail.released)}</strong></div>
                <div><span>Tasks submitted</span><strong>{detail.submittedCount} / {detail.taskCount}</strong></div>
              </div>
              <p className="muted">{detail.progress.unsubmitted} unsubmitted · {detail.progress.awaitingReview} awaiting review · {detail.progress.accepted} accepted · {detail.progress.rejectedByReviewers + detail.progress.rejectedByOrganization} rejected · {detail.progress.settled} settled</p>
              <div className="line owner-controls"><span className="muted">Token base units · <Address value={detail.mint} label="Mint" /></span>
                {owner && <div className="actions">
                  {detail.progress.settled > 0 && <a className="button outline" href={`/api/vault?campaign=${detail.address}&export=jsonl`} download>Export settled labels</a>}
                  {detail.status === CampaignStatus.Open && <button className="button outline" disabled={busy}
                    onClick={() => transact("close", { campaign: detail.address })}>Close · release {units(BigInt(detail.price) * BigInt(detail.taskCount - detail.submittedCount))}</button>}
                  <button className="button primary" disabled={busy || BigInt(detail.released) === 0n}
                    onClick={() => transact("withdraw", { campaign: detail.address })}>Withdraw released funds</button>
                </div>}
              </div>
            </section>
            <div className="workspace">
              <section className="panel tasks">
                <div className="line"><h2>Tasks</h2>{mode === "Review desk" && detail.nextReview !== null &&
                  <button className="text-button" onClick={() => select(detail.address, detail.nextReview)}>Next review <ArrowRight size={15} /></button>}</div>
                {detail.statuses.map((item, index) => <button className={`task-row ${index === task ? "selected" : ""}`}
                  key={item.key} onClick={() => select(detail.address, index)}>
                  <FileText size={17} /><span><strong>Task {index + 1}</strong><Status status={item.status} /></span><ChevronRight size={16} />
                </button>)}
              </section>
              <section className="panel stack task-panel" key={`${detail.address}/${task}`}>
                {task === null ? <div className="empty"><FileText size={28} /><h2>Select a task</h2><p>Open a task to see its prompt and verified submission state.</p></div> : <>
                  <div className="line"><h2>Task {task + 1}</h2><Status status={current?.status ?? null} /></div>
                  <p className="prompt">{detail.prompts[task]}</p>
                  {!current && detail.status === CampaignStatus.Open && <form className="form stack" onSubmit={e => {
                    e.preventDefault(); submitDraft({ kind: "answer", ...context, body: value(e, "answer") });
                  }}><label>Your answer<textarea required maxLength={8000} rows={5} name="answer" /></label>
                    <button className="button primary" disabled={busy}>Submit answer <ArrowRight size={16} /></button></form>}
                  {current && <>
                    <div className="task-proof">
                      <Address value={current.key} label="Submission on Solana" />
                      <span className="fingerprint" title={current.fingerprint}><Fingerprint size={15} /> {short(current.fingerprint)}</span>
                    </div>
                    {current.visible && <div className="answer"><h3>{current.visible.level === "full" ? "Answer" : "Answer preview"}</h3><p>{current.visible.text}</p></div>}
                    {current.status === SubmissionStatus.Accepted && <div className="deadline"><Clock3 size={18} />
                      <div><strong>{windowOpen ? "Owner approval window open" : "Ready to settle"}</strong><span>{new Date(end).toLocaleString()}</span></div></div>}
                    {current.canReview && <form className="form stack" onSubmit={e => {
                      e.preventDefault(); submitDraft({ kind: "review", ...context, body: value(e, "note"), approve: value(e, "verdict") === "approve", rating: Number(value(e, "rating")) });
                    }}><div className="inline"><label>Verdict<select name="verdict"><option value="approve">Approve</option><option value="reject">Reject</option></select></label>
                      <label>Rating<select name="rating" defaultValue="4">{[1, 2, 3, 4, 5].map(n => <option key={n}>{n}</option>)}</select></label></div>
                      <label>Review note<textarea required maxLength={8000} rows={3} name="note" /></label>
                      <button className="button primary" disabled={busy}>Submit review <ShieldCheck size={16} /></button></form>}
                    {owner && current.status === SubmissionStatus.Accepted && windowOpen && <form className="form stack" onSubmit={e => {
                      e.preventDefault(); submitDraft({ kind: "reason", ...context, body: value(e, "reason") });
                    }}><label>Rejection reason<textarea name="reason" required maxLength={8000} rows={3} /></label>
                      <button className="button outline" disabled={busy}>Reject submission</button></form>}
                    {current.status === SubmissionStatus.Accepted && !windowOpen &&
                      <button className="button primary" disabled={busy} onClick={() => transact("settle", context)}>Settle submission <ArrowDownLeft size={16} /></button>}
                    {current.canClaim && <button className="button primary" disabled={busy} onClick={() => transact("claim", context)}>Claim {units(detail.reviewFee)} base units</button>}
                    {current.claimed && <p className="muted">Review fee claimed.</p>}
                    {current.notes.length > 0 && <div className="answer"><h3>Review notes</h3>{current.notes.map((item, i) =>
                      <div className="note" key={i}><strong>{item.approve ? "Approved" : "Rejected"} · {item.rating}/5</strong><p>{item.body}</p></div>)}</div>}
                    {current.reason && <div className="answer"><h3>Owner rejection reason</h3><p>{current.reason}</p></div>}
                  </>}
                </>}
              </section>
            </div>
          </> : <section className="panel stack">
            <div className="line"><div><p className="eyebrow">WORKSPACE</p><h1>{mode}</h1></div>
              {mode !== "Review desk" && <button className="button primary" onClick={() => setCreate(true)}>New campaign <ArrowRight size={16} /></button>}</div>
            {list.length ? <div className="campaign-list">{list.map(item => <button key={item.address} className="campaign-tile" onClick={() => select(item.address)}>
              <span className="tile-icon"><Layers3 size={20} /></span><span><strong>{item.title}</strong><small>{short(item.address)}</small></span><ChevronRight size={18} />
            </button>)}</div> : <div className="empty"><Layers3 size={30} /><h2>No campaigns here yet</h2><p>Fund a campaign to publish the first tasks.</p></div>}
          </section>}
        </>}
        {!!state.drafts?.length && <section className="panel stack drafts">
          <h2>Saved content</h2>
          {state.drafts.map(draft => <div className="row" key={draft.id}>
            <span>{draft.kind[0].toUpperCase() + draft.kind.slice(1)} · {short(draft.campaign)}{draft.taskIndex === null ? "" : ` · Task ${draft.taskIndex + 1}`}</span>
            <div className="actions">
              <button className="button quiet" disabled={busy} onClick={() => void run(async () => {
                const published = await confirmDraft(draft.id);
                setNotice({ message: published ? "Content confirmed and published." : "Matching on-chain content has yet to finalize." });
                await refresh();
              })}>Retry confirmation</button>
              <button className="button outline" disabled={busy} onClick={() => void run(() => sign({ kind: "draft", id: draft.id }, draft.id))}>Sign draft</button>
            </div>
          </div>)}
        </section>}
      </>}
      <footer className="footer">
        <span><img src="/vault.svg" alt="" width="23" height="23" /> LabelVault</span>
        <div>{state?.program && <Address value={state.program} label="Program" />}{state?.mint && <Address value={state.mint} label="Demo mint" />}</div>
      </footer>
    </main>
    {picker && <div className="overlay" onClick={() => setPicker(false)}>
      <section className="modal stack" role="dialog" aria-modal="true" aria-labelledby="connect-title" onClick={e => e.stopPropagation()}>
        <div className="line"><h2 id="connect-title">Connect a Solana wallet</h2><button className="text-button" aria-label="Close wallet picker" onClick={() => setPicker(false)}><X size={19} /></button></div>
        <p>Choose a wallet with devnet enabled and sign the message to open your workspace.</p>
        {providers.length ? providers.map(provider => <button className="wallet-option" key={provider.name} disabled={busy} onClick={() => void connect(provider)}>
          <img src={provider.icon} width={26} height={26} alt="" />{provider.name}<ChevronRight size={18} />
        </button>) : <p className="wallet-empty"><Wallet size={20} /> Open this page in a browser with a Solana Wallet Standard extension.</p>}
        {notice?.error && <p className="muted" role="alert">{notice.message}</p>}
      </section>
    </div>}
  </>;
}
