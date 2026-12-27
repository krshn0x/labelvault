"use client";

import Image from "next/image";
import Link from "next/link";
import { useTheme } from "next-themes";
import { useEffect, useRef, useState } from "react";
import { ArrowUpRight, Menu, Moon, Sun, Wallet, ChevronDown, LogOut, X } from "lucide-react";
import { usePhantom } from "@/components/labelvault/phantom-session";
import { shortAddress } from "@/components/labelvault/types";
import { Landing } from "@/components/labelvault/landing";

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
      <a href="#roles">Roles</a>
      <a href="#workflow">Product tour</a>
      <a href="#about">How it works</a>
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

function WalletControl() {
  const { wallet, connecting, connect, disconnect, message, cancel } = usePhantom();
  const [open, setOpen] = useState(false);
  const control = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!open) return;
    function closeOutside(event: PointerEvent) {
      if (!control.current?.contains(event.target as Node)) setOpen(false);
    }
    document.addEventListener("pointerdown", closeOutside);
    return () => document.removeEventListener("pointerdown", closeOutside);
  }, [open]);

  return <div className="lv-wallet-control" ref={control}
    onBlur={event => { if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false); }}
    onKeyDown={event => {
      if (event.key === "Escape" && open) {
        setOpen(false);
        trigger.current?.focus();
      }
    }}>
    {wallet ? <>
      <button className="button outline" ref={trigger} onClick={() => setOpen(!open)}
        title={wallet.account.address} aria-expanded={open} aria-controls="wallet-options">
        <Wallet size={16} />{shortAddress(wallet.account.address, 4, 4)}<ChevronDown size={14} />
      </button>
      {open && <div className="lv-wallet-popover" id="wallet-options">
        <strong>Phantom · Devnet</strong>
        <code>{wallet.account.address}</code>
        <Link href="/wallet">Open workspace <ArrowUpRight size={15} /></Link>
        <button onClick={() => { setOpen(false); void disconnect(); }}>Disconnect <LogOut size={15} /></button>
      </div>}
    </> : <>
      <button className="button primary" ref={trigger} disabled={connecting}
        onClick={() => { setOpen(true); void connect(); }}>
        <Wallet size={16} />{connecting ? "Connecting…" : "Connect wallet"}
      </button>
      {connecting && <div className="lv-wallet-popover">
        <span role="status">Confirm the connection in Phantom.</span>
        <button onClick={() => { setOpen(false); cancel(); }}>Cancel <X size={15} /></button>
      </div>}
      {open && message && <div className="lv-wallet-popover">
        <span role="alert">{message}</span>
        <button onClick={() => setOpen(false)}>Dismiss <X size={15} /></button>
      </div>}
    </>}
  </div>;
}

export default function Home() {
  return <>
    <a className="lv-skip" href="#main">Skip to content</a>
    <header className="header"><div className="header-inner">
      <Link href="/" className="brand" aria-label="LabelVault home">
        <Image unoptimized src="/vault.svg" alt="" width={40} height={40} /><span>LabelVault</span>
      </Link>
      <ProductNav />
      <div className="header-controls">
        <ThemeToggle />
        <WalletControl />
      </div>
    </div></header>
    <div className="lv-public-frame">
      <main id="main" className="layout">
        <Landing />
        <footer className="footer"><span><Image unoptimized src="/vault.svg" alt="" width={26} height={26} /> LabelVault</span>
          <span>Solana Devnet · 72-hour review</span><a className="address" href="https://explorer.solana.com/address/5Gcnhh9acVyx2QTG9gtdG1gr4pLJhfTk7RR1wihH6cYn?cluster=devnet" target="_blank" rel="noreferrer">Solana program <ArrowUpRight size={15} /></a></footer>
      </main>
    </div>
  </>;
}
