"use client";

import Image from "next/image";
import Link from "next/link";
import { useTheme } from "next-themes";
import { getWallets } from "@wallet-standard/app";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, ChevronRight, ClipboardCheck, Database, Layers3, LockKeyhole, Menu, Moon, Settings2, Sun, Wallet, X } from "lucide-react";
import { Landing } from "@/components/labelvault/landing";
import { DemoWorkspace } from "@/components/labelvault/demo-workspace";
import { shortAddress, type Provider, type WalletConnection, type WorkspaceSeat } from "@/components/labelvault/types";

const views = [
  { seat: "Campaigns", slug: "work", label: "Find work", icon: Layers3 },
  { seat: "My campaigns", slug: "campaigns", label: "My campaigns", icon: Database },
  { seat: "Review desk", slug: "reviews", label: "Review desk", icon: ClipboardCheck },
  { seat: "Administration", slug: "admin", label: "Administration", icon: Settings2 },
] as const;

type Location = { mode: WorkspaceSeat | null; selection: string | null; task: number | null; create: boolean };
const landing: Location = { mode: null, selection: null, task: null, create: false };

function readLocation(): Location {
  const query = new URLSearchParams(window.location.search);
  const selection = query.get("campaign");
  const task = query.get("task");
  const mode = views.find(view => view.slug === query.get("view"))?.seat ?? (selection ? "Campaigns" : null);
  return { mode, selection, task: selection && task && /^\d{1,3}$/.test(task) ? Number(task) : null,
    create: mode === "My campaigns" && query.get("new") === "1" };
}

function locationUrl(location: Location) {
  if (!location.mode) return "/";
  const params = new URLSearchParams({ view: views.find(view => view.seat === location.mode)!.slug });
  if (location.selection) params.set("campaign", location.selection);
  if (location.selection && location.task !== null) params.set("task", String(location.task));
  if (location.create) params.set("new", "1");
  return "/?" + params.toString();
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
      <Link href="/wallet">Wallets</Link>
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
  const [location, setLocation] = useState<Location>(landing);
  const [providers, setProviders] = useState<readonly Provider[]>([]);
  const [connected, setConnected] = useState<WalletConnection | null>(null);
  const [picker, setPicker] = useState(false);
  const [busy, setBusy] = useState(false);
  const [walletNotice, setWalletNotice] = useState<{ text: string; error?: boolean }>();
  const pendingConnection = useRef<AbortController | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const { mode, selection, task, create } = location;

  useEffect(() => {
    const registry = getWallets();
    const update = () => setProviders(registry.get().filter(provider => provider.features["standard:connect"] &&
      provider.chains.some(chain => chain.startsWith("solana:"))));
    const restore = () => setLocation(readLocation());
    const timer = window.setTimeout(() => { update(); restore(); }, 0);
    const removeRegister = registry.on("register", update);
    const removeUnregister = registry.on("unregister", update);
    window.addEventListener("popstate", restore);
    return () => { clearTimeout(timer); removeRegister(); removeUnregister(); window.removeEventListener("popstate", restore); };
  }, []);

  useEffect(() => {
    if (picker && !dialog.current?.open) dialog.current?.showModal();
    if (!picker && dialog.current?.open) dialog.current.close();
  }, [picker]);

  useEffect(() => {
    if (!connected) return;
    const events = connected.provider.features["standard:events"] as {
      on?: (event: "change", callback: (change: { accounts?: Provider["accounts"] }) => void) => () => void;
    } | undefined;
    return events?.on?.("change", ({ accounts }) => {
      if (!accounts) return;
      if (!accounts.some(account => account.address === connected.account.address)) {
        setConnected(null);
        setWalletNotice({ text: "Wallet account changed. Reconnect to display the new address." });
      }
    });
  }, [connected]);

  function navigate(next: Location) {
    if (locationUrl(next) !== locationUrl(location) || window.location.hash) window.history.pushState(null, "", locationUrl(next));
    if (!mode || !next.mode) window.scrollTo(0, 0);
    setLocation(next);
  }
  function enter(seat: WorkspaceSeat, newCampaign = false) {
    navigate({ ...landing, mode: seat, create: newCampaign });
  }
  function navigateDemo(seat: WorkspaceSeat, campaign?: string, index?: number, newCampaign = false) {
    navigate({ mode: seat, selection: campaign ?? null, task: index ?? null, create: newCampaign });
  }
  function cancelPicker() {
    pendingConnection.current?.abort();
    pendingConnection.current = null;
    setBusy(false);
    setWalletNotice(undefined);
    setPicker(false);
  }
  async function connect(provider: Provider) {
    if (pendingConnection.current) return;
    const request = new AbortController();
    pendingConnection.current = request;
    setBusy(true);
    setWalletNotice({ text: `Open ${provider.name}, unlock it and approve the connection.` });
    try {
      const feature = provider.features["standard:connect"] as { connect: () => Promise<{ accounts: Provider["accounts"] }> };
      // The demo only displays a public address. It needs no backend challenge or signature.
      const { accounts } = await feature.connect();
      if (request.signal.aborted) return;
      const account = accounts.find(item => item.chains.some(chain => chain.startsWith("solana:")));
      if (!account) throw new Error("Select a Solana account in your wallet.");
      setConnected({ provider, account });
      setPicker(false);
      setWalletNotice({ text: `${provider.name} connected. Local demo active. Select Wallet workspace for real transactions.` });
    } catch (error) {
      if (request.signal.aborted) return;
      const code = error && typeof error === "object" && "code" in error ? error.code : undefined;
      const text = code === 4001 ? "Connection declined. Select your wallet to try again."
        : code === -32002 ? `A request is already open. Check the ${provider.name} extension in your toolbar.`
        : error instanceof Error && error.message ? error.message : `Unlock ${provider.name} and try again.`;
      setWalletNotice({ text, error: true });
    } finally {
      if (!request.signal.aborted) {
        pendingConnection.current = null;
        setBusy(false);
      }
    }
  }
  async function disconnect() {
    if (connected) {
      const feature = connected.provider.features["standard:disconnect"] as { disconnect?: () => Promise<void> } | undefined;
      try { await feature?.disconnect?.(); } catch { /* Clear the local connection even if the wallet was already locked. */ }
    }
    setConnected(null);
    setWalletNotice(undefined);
  }

  return <>
    <a className="lv-skip" href="#main">Skip to content</a>
    <header className="header"><div className="header-inner">
      <button className="brand" onClick={() => navigate(landing)} aria-label="LabelVault home">
        <Image unoptimized src="/vault.svg" alt="" width={40} height={40} /><span>LabelVault</span>
      </button>
      {!mode && <ProductNav />}
      <div className="header-controls">
        <ThemeToggle />
        {mode && <span className="network"><i /> Demo</span>}
        {mode && (connected ? <button className="button quiet wallet-id" onClick={() => void disconnect()} aria-label="Disconnect wallet">
          <Wallet size={15} /> {shortAddress(connected.account.address)} <X size={14} /></button>
          : <button className="button outline" onClick={() => { setWalletNotice(undefined); setPicker(true); }}><Wallet size={16} /> Connect wallet</button>)}
        {!mode && <button className="button primary" onClick={() => enter("Campaigns")}>Open demo <ArrowUpRight size={16} /></button>}
      </div>
    </div></header>
    <div className={mode ? "lv-app-frame" : "lv-public-frame"}>
      {mode && <aside className="lv-sidebar"><nav aria-label="Workspace views">
        {views.map(({ seat, label, icon: Icon }) => <button key={seat} aria-current={seat === mode ? "page" : undefined}
          onClick={() => navigateDemo(seat, seat === "Administration" ? undefined : selection ?? undefined, task ?? undefined)}>
          <Icon size={17} />{label}</button>)}</nav>
        <div className="lv-sidebar-foot"><LockKeyhole size={16} /><span>Workflow simulation</span></div>
      </aside>}
      <main id="main" className={mode ? "layout lv-work-main" : "layout"}>
        {mode ? <>
          <div className="lv-workbar"><div>Workspace <ChevronRight size={13} /> {views.find(view => view.seat === mode)?.label}</div>
            <Link href="/wallet" className="button outline"><Wallet size={15} /> Wallet workspace</Link></div>
          {walletNotice && !picker && <div className={`notice ${walletNotice.error ? "error" : ""}`} role={walletNotice.error ? "alert" : "status"}>
            <span>{walletNotice.text}</span><button aria-label="Dismiss wallet status" onClick={() => setWalletNotice(undefined)}><X size={15} /></button></div>}
          <DemoWorkspace seat={mode} create={create} selection={selection} taskIndex={task} onNavigate={navigateDemo} />
        </> : <Landing onEnter={enter} />}
        <footer className="footer"><span><Image unoptimized src="/vault.svg" alt="" width={26} height={26} /> LabelVault</span>
          <span>Interactive workflow demo</span><a className="address" href="https://explorer.solana.com/address/5Gcnhh9acVyx2QTG9gtdG1gr4pLJhfTk7RR1wihH6cYn?cluster=devnet" target="_blank" rel="noreferrer">Solana program <ArrowUpRight size={13} /></a></footer>
      </main>
    </div>
    <dialog ref={dialog} className="modal" aria-labelledby="connect-title" onCancel={cancelPicker}
      onClick={event => { if (event.target === event.currentTarget) cancelPicker(); }}>
      <section className="stack">
        <div className="line"><h2 id="connect-title">Connect a Solana wallet</h2><button className="text-button" aria-label="Close wallet picker" onClick={cancelPicker}><X size={19} /></button></div>
        <p>Optional for the demo. Connecting displays your wallet address. Demo actions require no signatures or transactions.</p>
        {providers.length ? [...providers].sort((a, b) => Number(b.name === "Phantom") - Number(a.name === "Phantom")).map(provider =>
          <button className="wallet-option" key={provider.name} disabled={busy} onClick={() => void connect(provider)}>
            <Image unoptimized src={provider.icon} width={26} height={26} alt="" />{provider.name}<ChevronRight size={18} /></button>)
          : <><p className="wallet-empty"><Wallet size={20} /> Open in Google Chrome with the Phantom extension installed and unlocked.</p>
            <a className="button outline" href="https://phantom.com/download" target="_blank" rel="noreferrer">Get Phantom <ArrowUpRight size={15} /></a></>}
        {walletNotice && <p role={walletNotice.error ? "alert" : "status"} className="muted">{walletNotice.text}</p>}
        <button className="button quiet" onClick={cancelPicker}>Continue without wallet</button>
      </section>
    </dialog>
  </>;
}
