"use client";

import Image from "next/image";
import Link from "next/link";
import { useTheme } from "next-themes";
import { useRef, useState } from "react";
import { ArrowUpRight, Menu, Moon, Sun, X } from "lucide-react";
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
  return <>
    <a className="lv-skip" href="#main">Skip to content</a>
    <header className="header"><div className="header-inner">
      <Link href="/" className="brand" aria-label="LabelVault home">
        <Image unoptimized src="/vault.svg" alt="" width={40} height={40} /><span>LabelVault</span>
      </Link>
      <ProductNav />
      <div className="header-controls">
        <ThemeToggle />
        <Link href="/wallet?new=1" className="button primary">Create campaign <ArrowUpRight size={16} /></Link>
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
