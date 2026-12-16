"use client";

import Image from "next/image";
import { useTheme } from "next-themes";
import { getWallets } from "@wallet-standard/app";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ArrowDownLeft, ArrowLeft, ArrowRight, ArrowUpRight, Check, ChevronRight, CircleHelp,
  Clock3, FileText, Fingerprint, Layers3, RefreshCw, ShieldCheck, Wallet, Sun, Moon, X, Database, ClipboardCheck, Settings2, Download, LockKeyhole, Menu, PanelTop } from "lucide-react";
import { CampaignStatus, SubmissionStatus } from "@/shared/generated/types";
import { Landing } from "@/components/labelvault/landing";
import { CampaignForm } from "@/components/labelvault/campaign-form";
import { ApiError, errorMessage, formatRemainingWindow, formatUnits as units, shortAddress as short,
  SOLANA_CHAIN as chain, explorerUrl as explorer, vaultRequest as request,
  type Account, type Provider, type VaultState as State, type WalletConnection, type WorkspaceSeat } from "@/components/labelvault/types";

const states = ["Awaiting review", "Accepted", "Reviewer rejection", "Owner rejection", "Settled", "Review expired"];
const views = [
  { seat: "Campaigns", slug: "work", label: "Find work", icon: Layers3 },
  { seat: "My campaigns", slug: "campaigns", label: "My campaigns", icon: Database },
  { seat: "Review desk", slug: "reviews", label: "Review desk", icon: ClipboardCheck },
  { seat: "Administration", slug: "admin", label: "Administration", icon: Settings2 },
] as const;
type Location = { mode: WorkspaceSeat | null; selection: string | null; task: number | null; create: boolean };
const landing: Location = { mode: null, selection: null, task: null, create: false };
const b64 = (data: Uint8Array) => btoa(String.fromCharCode(...data));
const unb64 = (data: string) => Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
const encode = new TextEncoder();
const sleep = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));
type Notice = { message: string; signature?: string; error?: boolean; draft?: string };

function readLocation(): Location {
  const query = new URLSearchParams(window.location.search);
  const selection = query.get("campaign");
  const task = query.get("task");
  const mode = views.find(view => view.slug === query.get("view"))?.seat ?? (selection ? "Campaigns" : null);
  return { mode, selection, task: selection && task && /^\d{1,3}$/.test(task) ? Number(task) : null,
    create: mode === "My campaigns" && query.get("new") === "1" };
}

function locationUrl({ mode, selection, task, create }: Location) {
  if (!mode) return "/";
  const params = new URLSearchParams({ view: views.find(view => view.seat === mode)!.slug });
  if (selection) params.set("campaign", selection);
  if (selection && task !== null) params.set("task", String(task));
  if (create) params.set("new", "1");
  return `/?${params}`;
}

function loadReceipts(wallet: string): Record<string, string> {
  try { return JSON.parse(localStorage.getItem(`labelvault:receipts:${wallet}`) ?? "{}"); }
  catch { return {}; }
}

function Status({ status, closed = false }: { status: SubmissionStatus | null; closed?: boolean }) {
  return <span className={`status status-${status ?? (closed ? "closed" : "open")}`}><i />
    {status === null ? closed ? "Unsubmitted" : "Open task" : states[status]}</span>;
}

function Address({ value, label }: { value: string; label?: string }) {
  return <a className="address" href={explorer(`address/${value}`)} target="_blank" rel="noreferrer"
    title={value}>{label ?? short(value)}<ArrowUpRight size={13} /></a>;
}

function value(event: FormEvent<HTMLFormElement>, name: string) {
  return String(new FormData(event.currentTarget).get(name) ?? "");
}

function ProductNav() {
  const [open, setOpen] = useState(false);
  const toggle = useRef<HTMLButtonElement>(null);
  return <nav className="lv-public-nav" aria-label="Product"
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={event => {
      if (event.key === "Escape" && open) {
        setOpen(false);
        toggle.current?.focus();
      }
    }}>
    <button ref={toggle} aria-label="Navigation menu" aria-expanded={open} aria-controls="product-links"
      onClick={() => setOpen(!open)}>{open ? <X size={19} /> : <Menu size={19} />}</button>
    <div id="product-links" onClick={() => setOpen(false)}>
      <a href="#about">About</a>
      <a href="#workflow">Product tour</a>
      <a href="#pricing">Pricing</a>
      <a href="#faq">FAQ</a>
      <a href="https://github.com/krshn0x/labelvault" rel="noreferrer" target="_blank">GitHub <ArrowUpRight size={14} /></a>
    </div>
  </nav>;
}

function ThemeToggle() {
  const { resolvedTheme, setTheme } = useTheme();
  return <button className="lv-theme" aria-label="Toggle light and dark mode"
    onClick={() => setTheme(resolvedTheme === "dark" ? "light" : "dark")}>
    <Sun size={18} /><Moon size={18} />
  </button>;
}

export default function Home() {
  const [providers, setProviders] = useState<readonly Provider[]>([]);
  const [connected, setConnected] = useState<WalletConnection | null>(null);
  const [picker, setPicker] = useState(false);
  const [state, setState] = useState<State | null>(null);
  const [location, setLocation] = useState<Location>(landing);
  const locationRef = useRef(location);
  const { mode, selection, task, create } = location;
  const [busy, setBusy] = useState(false);
  const actionLock = useRef(false);
  const [loading, setLoading] = useState(false);
  const readVersion = useRef(0);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [now, setNow] = useState(0);
  const [receipts, setReceipts] = useState<Record<string, string>>({});
  const [funding, setFunding] = useState(false);
  const [closeOpen, setCloseOpen] = useState(false);
  const sessionWallet = state?.wallet;
  const requestCursor = useRef<string | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);

  async function refresh(campaign = locationRef.current.selection, index = locationRef.current.task) {
    const version = ++readVersion.current;
    const params = new URLSearchParams();
    if (requestCursor.current) params.set("requestAfter", requestCursor.current);
    if (campaign) params.set("campaign", campaign);
    if (campaign && index !== null) params.set("task", String(index));
    setLoading(true);
    try {
      const data = await request<State>(undefined, `?${params}`);
      if (version === readVersion.current) setState(data);
      return data;
    } finally {
      if (version === readVersion.current) setLoading(false);
    }
  }

  function navigate(next: Location) {
    if (locationUrl(next) !== locationUrl(locationRef.current) || window.location.hash) window.history.pushState(null, "", locationUrl(next));
    if (!next.mode || !locationRef.current.mode) window.scrollTo(0, 0);
    locationRef.current = next;
    setLocation(next);
    setCloseOpen(false);
    setNotice(null);
    void refresh(next.selection, next.task).catch(error => setNotice({ message: errorMessage(error), error: true }));
  }

  useEffect(() => {
    const registry = getWallets();
    const update = () => setProviders(registry.get().filter(provider =>
      provider.features["standard:connect"] && provider.features["solana:signMessage"] &&
      provider.features["solana:signAndSendTransaction"]));
    const restoreLocation = (event?: PopStateEvent) => {
      const current = readLocation();
      if (event && !current.mode && !locationRef.current.mode) return;
      locationRef.current = current;
      setLocation(current);
      setCloseOpen(false);
      void refresh(current.selection, current.task).catch(error => setNotice({ message: errorMessage(error), error: true }));
    };
    update();
    restoreLocation();
    const removeRegister = registry.on("register", update);
    const removeUnregister = registry.on("unregister", update);
    window.addEventListener("popstate", restoreLocation);
    const updateTime = () => setNow(Date.now());
    const initializeTime = window.setTimeout(updateTime, 0);
    const timer = window.setInterval(updateTime, 15_000);
    return () => {
      removeRegister();
      removeUnregister();
      window.removeEventListener("popstate", restoreLocation);
      window.clearTimeout(initializeTime);
      window.clearInterval(timer);
    };
  }, []);

  useEffect(() => {
    if (picker && !dialog.current?.open) dialog.current?.showModal();
    if (!picker && dialog.current?.open) dialog.current.close();
  }, [picker]);

  useEffect(() => {
    const load = window.setTimeout(() => setReceipts(sessionWallet ? loadReceipts(sessionWallet) : {}), 0);
    return () => window.clearTimeout(load);
  }, [sessionWallet]);

  useEffect(() => {
    if (!connected) return;
    const events = connected.provider.features["standard:events"] as {
      on?: (event: "change", listener: (event: { accounts?: readonly Account[] }) => void) => () => void;
    } | undefined;
    return events?.on?.("change", ({ accounts }) => {
      if (accounts && !accounts.some(account => account.address === connected.account.address)) {
        readVersion.current++;
        setLoading(false);
        setConnected(null);
        setState(previous => previous ? { program: previous.program, mint: previous.mint, wallet: null } : null);
        void request({ op: "signOut" }).catch(() => {});
      }
    });
  }, [connected]);

  async function run(fn: () => Promise<void>) {
    if (actionLock.current) return;
    actionLock.current = true;
    setBusy(true);
    setNotice(null);
    try { await fn(); }
    catch (error) { setNotice({ message: errorMessage(error), error: true }); }
    finally { actionLock.current = false; setBusy(false); }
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
      if (locationRef.current.mode) await refresh();
      else navigate({ ...landing, mode: "Campaigns" });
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
    setNotice({ message: "Approve the transaction in your wallet." });
    const [tx] = await sending.signAndSendTransaction({ account: connected.account, chain, transaction: unb64(transaction),
      options: { preflightCommitment: "confirmed" } });
    const { getBase58Decoder } = await import("@solana/kit");
    const signature = getBase58Decoder().decode(tx.signature);
    setNotice({ message: draft ? "Sent. Waiting for on-chain finality…" : "Transaction submitted. Refresh after finality.", signature });
    if (draft) saveReceipt(draft, signature);
    try {
      let status = "pending";
      for (let attempt = 0; attempt < 9 && status === "pending"; attempt++) {
        if (attempt) await sleep(2_500);
        status = (await request<{ status: string }>({ op: "transactionStatus", signature })).status;
      }
      if (status === "failed") {
        if (draft) saveReceipt(draft, null);
        setNotice({ message: "The transaction failed on-chain. Check the receipt before trying again.", signature, error: true });
        return;
      }
      if (status !== "finalized") {
        setNotice({ message: "Transaction submitted. Finality is pending.", signature, draft });
        return;
      }
      if (draft) {
        const published = await confirmDraft(draft, 3);
        setNotice({ message: published ? "Transaction finalized and content published." : "Finalized. Publication is pending.",
          signature, draft: published ? undefined : draft });
      } else setNotice({ message: "Transaction finalized.", signature });
      await refresh();
    } catch (error) {
      setNotice({ message: `Transaction submitted. ${errorMessage(error)}`, signature, draft, error: true });
    }
  }

  function saveReceipt(draft: string, signature: string | null) {
    if (!sessionWallet) return;
    const next = { ...loadReceipts(sessionWallet), ...receipts };
    if (signature === null) delete next[draft];
    else next[draft] = signature;
    setReceipts(next);
    try { localStorage.setItem(`labelvault:receipts:${sessionWallet}`, JSON.stringify(next)); }
    catch { /* The receipt remains available for this session. */ }
  }

  function retryPublication(draft: string, signature?: string) {
    void run(async () => {
      const status = signature && await request<{ status: string }>({ op: "transactionStatus", signature });
      if (status && status.status === "failed") {
        saveReceipt(draft, null);
        setNotice({ message: "The earlier transaction failed. The draft can be signed again.", signature, error: true });
        return;
      }
      const published = await confirmDraft(draft);
      setNotice({ message: published ? "Transaction finalized and content published." : "Waiting for matching finalized content.",
        signature, draft: published ? undefined : draft });
      await refresh();
    });
  }

  function submitDraft(payload: Record<string, unknown>) {
    void run(async () => {
      if (!connected || connected.account.address !== state?.wallet) {
        setPicker(true);
        throw new Error("Connect the wallet for this session to sign.");
      }
      const isCampaign = payload.kind === "campaign";
      setFunding(isCampaign);
      try {
        setNotice({ message: "Saving draft…" });
        const { id } = await request<{ id: string }>({ op: "stage", payload });
        try { await sign({ kind: "draft", id }, id); }
        catch (error) {
          await refresh().catch(() => {});
          throw error;
        }
        if (isCampaign) {
          const next = { ...landing, mode: "My campaigns" } as const;
          window.history.replaceState(null, "", locationUrl(next));
          locationRef.current = next;
          setLocation(next);
          await refresh(null, null).catch(() => {});
        }
      } finally {
        setFunding(false);
      }
    });
  }

  function transact(kind: string, extra: Record<string, unknown> = {}) {
    void run(() => sign({ kind, ...extra }));
  }

  function select(campaign: string | null, index: number | null = null) {
    navigate({ mode: mode ?? "Campaigns", selection: campaign, task: index, create: false });
  }

  function changeMode(next: WorkspaceSeat, begin = false) {
    navigate({ ...landing, mode: next, create: begin });
  }

  function enter(next: WorkspaceSeat, begin = false) {
    changeMode(next, begin);
    if (!state?.wallet) setPicker(true);
  }

  async function signOut() {
    await run(async () => {
      await request({ op: "signOut" });
      readVersion.current++;
      setLoading(false);
      setConnected(null);
      setState(previous => previous ? { program: previous.program, mint: previous.mint, wallet: null } : null);
    });
  }

  const detail = state?.detail?.address === selection ? state.detail : null;
  const current = detail?.task?.index === task ? detail?.task : null;
  const owner = !!detail && detail.owner === state?.wallet;
  const end = Number(current?.windowEnd ?? 0) * 1_000;
  const windowOpen = now === 0 || end > now;
  const taskReady = !loading && task !== null && task < (detail?.taskCount ?? 0) && !!detail?.statuses[task] &&
    (current !== null || detail.statuses[task].status === null);
  const title = views.find(view => view.seat === mode)?.label;
  const list = state?.campaigns?.filter(item => mode !== "My campaigns" || item.owner === state.wallet) ?? [];
  const context = detail ? { campaign: detail.address, taskIndex: task } : {};

  return <>
    <a className="lv-skip" href="#main">Skip to content</a>
    <header className="header">
      <div className="header-inner">
        <button className="brand" onClick={() => navigate(landing)} aria-label="LabelVault home">
          <Image unoptimized src="/vault.svg" alt="" width="40" height="40" /> <span>LabelVault</span>
        </button>
        {!mode && <ProductNav />}
        <div className="header-controls">
          <ThemeToggle />
          {mode && <span className="network"><i /> <span className="lv-solana">Solana </span>Devnet</span>}
          {mode && state?.wallet && <button className="button quiet wallet-id" onClick={() => void signOut()} aria-label={`Sign out of ${short(state.wallet)}`}><Wallet size={15} /> {short(state.wallet)} <X size={14} /></button>}
          {(!mode || !state?.wallet || !connected) && <button className="button primary" onClick={() => {
            if (!mode) enter("Campaigns");
            else setPicker(true);
          }}>{mode ? <><Wallet size={16} /> Connect wallet</> : <>Open app <ArrowUpRight size={16} /></>}</button>}
        </div>
      </div>
    </header>
    <div className={mode ? "lv-app-frame" : "lv-public-frame"}>
      {mode && <aside className="lv-sidebar">
        <nav aria-label="Workspace views">
          {views.filter(view => view.seat !== "Administration" || (state?.wallet && (state.admin || state.config === null))).map(({ seat, label, icon: Icon }) =>
            <button key={seat} aria-current={seat === mode ? "page" : undefined} onClick={() => changeMode(seat)}><Icon size={17} /> {label}</button>)}
        </nav>
        <div className="lv-sidebar-foot"><LockKeyhole size={16} /><span>Escrow on Solana</span>
          {state?.program && <Address value={state.program} label="Program" />}</div>
      </aside>}
      <main id="main" className={mode ? "layout lv-work-main" : "layout"} aria-busy={busy || loading}>
      {mode && <div className="lv-workbar"><div><PanelTop size={16} /> Workspace <ChevronRight size={13} /> {title}</div>
        <button className="text-button" disabled={busy || loading} onClick={() => void run(async () => { await refresh(); })}><RefreshCw size={15} /> Refresh</button>
      </div>}
      {notice && <div className={`notice ${notice.error ? "error" : ""}`} role={notice.error ? "alert" : "status"}>
        {notice.error ? <CircleHelp size={17} /> : <Check size={17} />}
        <span>{notice.message}</span>
        {notice.signature && <a href={explorer(`tx/${notice.signature}`)} target="_blank" rel="noreferrer">Explorer receipt <ArrowUpRight size={13} /></a>}
        {notice.draft && <button className="text-button" disabled={busy} onClick={() => retryPublication(notice.draft!, notice.signature)}>Retry publication</button>}
        <button aria-label="Dismiss message" onClick={() => setNotice(null)}><X size={16} /></button>
      </div>}
      {!mode ? <Landing onEnter={enter} /> : !state?.wallet ? <section className="panel empty lv-access">
        <Wallet size={26} /><h1>{create ? "Create a campaign" : title}</h1>
        <p>Connect a Solana wallet and sign in to open the workspace.</p>
        <button className="button primary" onClick={() => setPicker(true)}>Connect wallet <ArrowRight size={16} /></button>
      </section> : <>
        {mode === "Administration" && (state.admin || state.config === null) ? <section className="panel stack">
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
              <form className="form inline" onSubmit={e => { e.preventDefault(); transact("revokeReviewer", { reviewer: value(e, "reviewer") }); }}>
                <label>Reviewer wallet to revoke<input name="reviewer" required /></label>
                <button className="button outline" disabled={busy}>Revoke reviewer</button>
              </form>
              <form className="form stack" onSubmit={e => { e.preventDefault(); transact("rotatePayees", { treasury: value(e, "treasury"), buyback: value(e, "buyback") }); }}>
                <h2>Payout destinations</h2><p className="muted">Changes apply to future settlements, including existing campaigns.</p>
                <label>Treasury wallet<input name="treasury" required defaultValue={state.config.treasuryWallet} /></label>
                <label>Buyback wallet<input name="buyback" required defaultValue={state.config.buybackWallet} /></label>
                <button className="button outline" disabled={busy}>Update payout wallets</button>
              </form>
              <h2>Access requests</h2>
              {state.pendingRequests?.length ? state.pendingRequests.map(item => <div className="row" key={item.wallet}>
                <Address value={item.wallet} /><button className="button quiet" disabled={busy} onClick={() => void run(async () => {
                  await request({ op: "dismissReviewRequest", wallet: item.wallet }); await refresh();
                })}>Dismiss</button><button className="button outline" disabled={busy} onClick={() => transact("approve", { reviewer: item.wallet })}>Approve</button>
              </div>) : <p className="muted">No pending access requests on this page.</p>}
              <div className="actions"><button className="button quiet" disabled={busy} onClick={() => { requestCursor.current = null; void refresh(); }}>First page</button>
                {state.nextRequestCursor && <button className="button outline" disabled={busy} onClick={() => { requestCursor.current = state.nextRequestCursor!; void refresh(); }}>Next requests</button>}</div>
            </>}
          </> : <form className="form stack" onSubmit={e => { e.preventDefault(); transact("setup", { treasury: value(e, "treasury"), buyback: value(e, "buyback") }); }}>
            <p className="notice">Only the program upgrade authority can initialize configuration. Confirm both payout addresses with the project team before signing.</p>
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
            <button className="text-button" onClick={() => changeMode("My campaigns")}><ArrowLeft size={16} /> Campaigns</button>
            <h1>Create a campaign</h1>
            <CampaignForm mint={state.mint} ready={!!state.config} busy={busy} funding={funding} onSubmit={submitDraft} />
          </section> : detail && detail.address === selection ? <>
            <section className="panel campaign-header stack">
              <button className="text-button" onClick={() => select(null)}><ArrowLeft size={16} /> All campaigns</button>
              <div className="line"><div><p className="eyebrow">CAMPAIGN <Address value={detail.address} /></p><h1>{detail.title}</h1></div>
                <span className={`status ${detail.status === CampaignStatus.Open ? "status-open" : "status-closed"}`}><i />{detail.status === CampaignStatus.Open ? "Open" : "Closed"}</span></div>
              <div className="metrics">
                <div><span>Escrow balance</span><strong>{units(detail.vault)}</strong></div>
                <div><span>Trainer reward</span><strong>{units(detail.reward)}</strong></div>
                <div><span>Released funds</span><strong>{units(detail.released)}</strong></div>
                <div><span>Tasks submitted</span><strong>{detail.submittedCount} / {detail.taskCount}</strong></div>
              </div>
              <div className="lv-progress">
                <div className="lv-progress-track" aria-hidden="true">
                  {(["settled", "accepted", "awaitingReview", "rejectedByReviewers", "rejectedByOrganization", "unsubmitted"] as const)
                    .map(key => <span key={key} className={`lv-progress-${key}`} style={{ flexGrow: detail.progress[key] }} />)}
                </div>
                <div className="lv-progress-labels">
                  <span>{detail.progress.unsubmitted} {detail.status === CampaignStatus.Closed ? "unsubmitted" : "open"}</span><span>{detail.progress.awaitingReview} in review</span>
                  <span>{detail.progress.accepted} accepted</span><span>{detail.progress.rejectedByReviewers + detail.progress.rejectedByOrganization} rejected</span>
                  <span>{detail.progress.settled} settled</span><span>{detail.progress.expired} expired</span>
                </div>
              </div>
              <div className="line owner-controls"><span className="muted">Token base units · <Address value={detail.mint} label="Mint" /></span>
                {owner && <div className="actions">
                  {detail.progress.settled > 0 && <a className="button outline" href={`/api/vault?campaign=${detail.address}&export=jsonl`} download><Download size={15} /> Export settled labels</a>}
                  {detail.status === CampaignStatus.Open && <button className="button outline" disabled={busy}
                    onClick={() => setCloseOpen(open => !open)}>Close campaign</button>}
                  <button className="button primary" disabled={busy || BigInt(detail.released) === 0n}
                    onClick={() => transact("withdraw", { campaign: detail.address })}>Withdraw released funds</button>
                </div>}
              </div>
              {owner && <form className="form inline" onSubmit={e => { e.preventDefault(); transact("approveTrainer", { campaign: detail.address, trainer: value(e, "trainer") }); }}>
                <label>Trainer wallet<input name="trainer" required placeholder="Approve a trainer for this campaign" /></label>
                <button className="button outline" disabled={busy}>Approve trainer</button>
              </form>}
              {owner && <form className="form inline" onSubmit={e => { e.preventDefault(); transact("revokeTrainer", { campaign: detail.address, trainer: value(e, "trainer") }); }}>
                <label>Trainer wallet to revoke<input name="trainer" required /></label>
                <button className="button quiet" disabled={busy}>Revoke trainer</button>
              </form>}
              {owner && closeOpen && <div className="notice lv-close"><div>
                <strong>Close this campaign?</strong>
                <p>{units(BigInt(detail.price) * BigInt(detail.taskCount - detail.submittedCount))} base units for unsubmitted tasks will become withdrawable. Submitted tasks stay reserved.</p></div>
                <button className="button outline" onClick={() => setCloseOpen(false)}>Cancel</button>
                <button className="button primary" disabled={busy} onClick={() => { setCloseOpen(false); transact("close", { campaign: detail.address }); }}>Confirm close</button>
              </div>}
            </section>
            <div className="workspace">
              <section className="panel tasks">
                <div className="line"><h2>Tasks</h2>{mode === "Review desk" && detail.nextReview !== null &&
                  <button className="text-button" onClick={() => select(detail.address, detail.nextReview)}>Next review <ArrowRight size={15} /></button>}</div>
                {detail.statuses.map((item, index) => <button className={`task-row ${index === task ? "selected" : ""}`} aria-current={index === task ? "true" : undefined}
                  key={item.key} onClick={() => select(detail.address, index)}>
                  <FileText size={17} /><span><strong>Task {index + 1}</strong><small>{detail.prompts[index]}</small><Status status={item.status} closed={detail.status === CampaignStatus.Closed} /></span><ChevronRight size={16} />
                </button>)}
              </section>
              <section className="panel stack task-panel" key={`${detail.address}/${task}`}>
                {task === null || !taskReady ? <div className="empty"><FileText size={28} /><h2>{loading ? "Loading task…" : task === null ? "Select a task" : "Task unavailable"}</h2><p>{task === null ? "Open a task to see its prompt and verified submission state." : "Refresh or select another task."}</p></div> : <>
                  <div className="line"><h2>Task {task + 1}</h2><Status status={current?.status ?? null} closed={detail.status === CampaignStatus.Closed} /></div>
                  <div className="prompt"><span>DATASET PROMPT</span><p>{detail.prompts[task]}</p></div>
                  {!current && detail.status === CampaignStatus.Open && detail.trainerApproved && <form className="form stack" onSubmit={e => {
                    e.preventDefault(); submitDraft({ kind: "answer", ...context, body: value(e, "answer") });
                  }}><label>Your answer<textarea required maxLength={8000} rows={5} name="answer" /></label>
                    <button className="button primary" disabled={busy}>Submit answer <ArrowRight size={16} /></button></form>}
                  {!current && !detail.trainerApproved && <p className="notice">The campaign owner must approve your wallet before you can submit work.</p>}
                  {current && <>
                    <div className="task-proof">
                      <Address value={current.key} label="Submission on Solana" />
                      <span className="fingerprint" title={current.fingerprint}><Fingerprint size={15} /> {short(current.fingerprint)}</span>
                    </div>
                    {current.visible && <div className="answer"><h3>{current.visible.level === "full" ? "Answer" : "Answer preview"}</h3><p>{current.visible.text}</p>
                      {current.visible.level === "preview" && <p className="muted">The complete label becomes available after settlement.</p>}</div>}
                    {current.status === SubmissionStatus.Accepted && <div className="deadline"><Clock3 size={18} />
                      <div><strong>{windowOpen ? "Owner approval window open" : "Ready to settle"}</strong><span>{formatRemainingWindow(end, now)} · {new Date(end).toLocaleString()}</span></div></div>}
                    {current.canReview && <form className="form stack" onSubmit={e => {
                      e.preventDefault(); submitDraft({ kind: "review", ...context, body: value(e, "note"), approve: value(e, "verdict") === "approve", rating: Number(value(e, "rating")) });
                    }}>
                      <fieldset className="lv-choices"><legend>Verdict</legend>
                        <label><input type="radio" name="verdict" value="approve" required /> Approve</label>
                        <label><input type="radio" name="verdict" value="reject" /> Reject</label>
                      </fieldset>
                      <fieldset className="lv-choices"><legend>Rating out of 5</legend>
                        {[1, 2, 3, 4, 5].map(n => <label key={n}><input type="radio" name="rating" value={n} required /> {n}</label>)}
                      </fieldset>
                      <label>Review note<textarea required maxLength={8000} rows={3} name="note" /></label>
                      <button className="button primary" disabled={busy}>Submit review <ShieldCheck size={16} /></button></form>}
                    {owner && current.status === SubmissionStatus.Accepted && windowOpen && <form className="form stack" onSubmit={e => {
                      e.preventDefault(); submitDraft({ kind: "reason", ...context, body: value(e, "reason") });
                    }}><label>Rejection reason<textarea name="reason" required maxLength={8000} rows={3} /></label>
                      <button className="button outline" disabled={busy}>Reject submission</button></form>}
                    {current.status === SubmissionStatus.Accepted && !windowOpen &&
                      <button className="button primary" disabled={busy} onClick={() => transact("settle", context)}>Settle submission <ArrowDownLeft size={16} /></button>}
                    {current.status === SubmissionStatus.AwaitingReview && <div className="notice">
                      <p>Review deadline {new Date(Number(current.windowEnd) * 1000).toLocaleString()}. Unreviewed work can be expired after this time to release the task budget.</p>
                      {now >= Number(current.windowEnd) * 1000 && <button className="button outline" disabled={busy} onClick={() => transact("expire", context)}>Release expired task budget</button>}
                    </div>}
                    {current.canClaim && <button className="button primary" disabled={busy} onClick={() => transact("claim", context)}>Claim {units(detail.reviewFee)} base units</button>}
                    {current.claimed && <p className="muted">Review fee claimed.</p>}
                    {current.notes.length > 0 && <div className="answer"><h3>Review notes</h3>{current.notes.map((item, i) =>
                      <div className="note" key={i}><strong>{item.approve ? "Approved" : "Rejected"} · {item.rating}/5</strong><p>{item.body}</p></div>)}</div>}
                    {current.reason && <div className="answer"><h3>Owner rejection reason</h3><p>{current.reason}</p></div>}
                  </>}
                </>}
              </section>
            </div>
          </> : selection ? <section className="panel empty"><Layers3 size={26} /><h1>{loading ? "Loading campaign…" : "Campaign unavailable"}</h1>
            <button className="button outline" onClick={() => changeMode(mode)}>Back to {title}</button>
          </section> : <section className="panel stack">
            <div className="line"><div><h1>{title}</h1><p className="muted">{mode === "Review desk" ? "Select a campaign to find its next eligible review." : "Browse funded data labeling campaigns."}</p></div>
              {mode !== "Review desk" && <button className="button primary" onClick={() => changeMode("My campaigns", true)}>New campaign <ArrowRight size={16} /></button>}</div>
            {list.length ? <div className="campaign-list">{list.map(item => <button key={item.address} className="campaign-tile" onClick={() => select(item.address)}>
              <span className="tile-icon"><Layers3 size={20} /></span><span><strong>{item.title}</strong><small>{short(item.address)}</small></span><ChevronRight size={18} />
            </button>)}</div> : <div className="empty"><Layers3 size={30} /><h2>No campaigns here yet</h2><p>Fund a campaign to publish the first tasks.</p></div>}
          </section>}
        </>}
        {!!state.drafts?.length && <section className="panel stack drafts">
          <h2>Saved content</h2><p className="muted">Unpublished drafts expire after seven days. Keep a copy while awaiting publication.</p>
          {state.drafts.map(draft => <div className="row" key={draft.id}>
            <span>{draft.kind[0].toUpperCase() + draft.kind.slice(1)} · {short(draft.campaign)}{draft.taskIndex === null ? "" : ` · Task ${draft.taskIndex + 1}`}</span>
            <div className="actions">
              {receipts[draft.id] && <a className="button quiet" href={explorer(`tx/${receipts[draft.id]}`)} target="_blank" rel="noreferrer">Receipt <ArrowUpRight size={13} /></a>}
              <button className="button quiet" disabled={busy} onClick={() => void run(async () => {
                await request({ op: "discardDraft", id: draft.id }); await refresh();
              })}>Discard draft</button>
              <button className="button quiet" disabled={busy} onClick={() => retryPublication(draft.id, receipts[draft.id])}>Retry publication</button>
              {!receipts[draft.id] && <button className="button outline" disabled={busy} onClick={() => void run(async () => {
                try { await request({ op: "publish", id: draft.id }); }
                catch (error) {
                  if (!(error instanceof ApiError) || error.status !== 409) throw error;
                  await sign({ kind: "draft", id: draft.id }, draft.id);
                  return;
                }
                setNotice({ message: "The existing transaction was finalized and published." });
                await refresh();
              })}>Sign draft</button>}
            </div>
          </div>)}
        </section>}
      </>}
      <footer className="footer">
        <span><Image unoptimized src="/vault.svg" alt="" width="26" height="26" /> LabelVault</span>
        {!mode && <span>Solana Devnet</span>}
        <div>{state?.program && <Address value={state.program} label="Program" />}{state?.mint && <Address value={state.mint} label="Demo mint" />}</div>
      </footer>
      </main>
    </div>
    <dialog ref={dialog} className="modal" aria-labelledby="connect-title" onClose={() => setPicker(false)}
      onClick={event => { if (event.target === event.currentTarget) setPicker(false); }}>
      <section className="stack">
        <div className="line"><h2 id="connect-title">Connect a Solana wallet</h2><button className="text-button" aria-label="Close wallet picker" onClick={() => setPicker(false)}><X size={19} /></button></div>
        <p>Choose a wallet with devnet enabled and sign the message to open your workspace.</p>
        {providers.length ? providers.map(provider => <button className="wallet-option" key={provider.name} disabled={busy} onClick={() => void connect(provider)}>
          <Image unoptimized src={provider.icon} width={26} height={26} alt="" />{provider.name}<ChevronRight size={18} />
        </button>) : <p className="wallet-empty"><Wallet size={20} /> Open this page in a browser with a Solana Wallet Standard extension.</p>}
        {notice?.error && <p className="muted" role="alert">{notice.message}</p>}
      </section>
    </dialog>
  </>;
}
