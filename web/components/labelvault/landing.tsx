import Image from "next/image";
import { DesktopDock } from "./desktop-dock";
import { AnswerPrint } from "./answer-print";
import { useEffect, useRef, useState } from "react";
import {
  BatteryFull, ChevronLeft, Copy, Maximize, Minimize, Mountain, Minus, PanelLeft, Plus, RotateCw, Share, MoveDiagonal2, Search, Wifi, X,
  ArrowRight, ArrowUpRight, ChevronDown, ChevronRight, CircleCheck, Check,
  FileJson, Fingerprint, Layers3, LayoutDashboard, ListChecks, LockKeyhole, MessageSquareText, ShieldCheck, Tags, Wallet, ArrowDown,
} from "lucide-react";
import Link from "next/link";
import { campaignFunding } from "@/shared/funding";
import { formatScaledUnits } from "./types";

import { MAX_TASKS } from "@/shared/dataset";

const roles = [
  {
    id: "organizations",
    title: "Organizations",
    description: "Fund a campaign and export reviewed labels for your model.",
    steps: [
      "Import prompts from CSV or JSONL.",
      "Sign the escrow deposit in Phantom.",
      "Approve labellers and share the file.",
      "Check accepted labels within 72 hours. Export after settlement.",
    ],
    action: "Create campaign",
    href: "/wallet?new=1",
  },
  {
    id: "trainers",
    title: "Labellers",
    description: "Turn prompts into training data and earn a reward for each settled task.",
    steps: [
      "Get wallet approval from the owner.",
      "Open the file and choose a prompt.",
      "Sign and share your work with reviewers.",
      "Receive your reward at settlement.",
    ],
    action: "Open tasks",
    href: "/wallet",
  },
  {
    id: "reviewers",
    title: "Reviewers",
    description: "Check each label independently and explain your vote.",
    steps: [
      "Get wallet approval from an admin.",
      "Verify the answer in the latest file.",
      "Vote, rate the answer and add a note.",
      "Claim your fee once an approved answer settles.",
    ],
    action: "Open review desk",
    href: "/wallet",
  },
] as const;

const questions = [
  ["What kinds of data can I label?", "LabelVault supports text prompts and written answers. You can ask labellers to classify a product review, route a support ticket to the right team, or compare two replies and explain which one better answers a question."],
  ["Do I need a wallet to try LabelVault?", "Yes. Open LabelVault in Chrome and connect Phantom. Each participant signs their own transactions on Solana Devnet and uses Devnet SOL for funding, rewards, network fees and account rent."],
  ["What can I upload?", "Add up to " + MAX_TASKS + " text prompts per campaign. Use a CSV column named prompt or a prompt field on each JSONL line."],
  ["What if the reviewers disagree?", "A third reviewer breaks the tie. Two matching votes decide whether the answer passes. Labellers cannot review their own submissions. The two approving reviewers earn fees after accepted work settles. Rejected work pays no fees and returns the task budget to its owner."],
  ["Can an owner reject an accepted answer?", "Yes. The owner can preview the answer and reject it with a reason before the window closes. The owner has 72 hours from acceptance. After that, anyone can submit the settlement transaction for an eligible answer. The owner can then export the full answer."],
  ["What happens to unused funds?", "Closing stops new submissions and releases the budget for untouched tasks. The owner can withdraw released funds. Unreviewed submissions have a 72-hour deadline. After it passes, anyone can expire the submission and release its budget. Escrow continues to reserve accepted rewards and earned fees."],
  ["What does Solana record?", "The program records campaign terms, votes, wrapped SOL transfers and fingerprints of the content. Prompts and answers stay in this browser. Share the campaign file privately with other devices. Settled JSONL records include each answer’s fingerprint."],
];

const demoShares = { trainerBps: 4000, reviewerBps: 3000, treasuryBps: 1500, buybackBps: 1500 };
const sampleReward = 2_000_000n; // 0.002 Devnet SOL

function solAmount(value: bigint) {
  const [whole, fraction = ""] = formatScaledUnits(value, 9).split(".");
  return whole + "." + fraction.padEnd(2, "0");
}

const previewSections = [
  { label: "Overview", icon: LayoutDashboard },
  { label: "Tasks", icon: ListChecks },
  { label: "Reviews", icon: ShieldCheck },
  { label: "Escrow", icon: Wallet },
] as const;

const exampleTasks = [
  ["The replacement arrived a day early and works perfectly.", "Settled", "Positive"],
  ["The new update fixed my connection issues.", "Accepted", "Positive"],
  ["Shipping took two weeks longer than promised.", "Open", null],
] as const;
const tasks = exampleTasks.map(([prompt, status, label], i) => ({
  id: String(i + 1).padStart(2, "0"), prompt, status, label,
}));
const sample = campaignFunding(sampleReward, tasks.length, demoShares);
const submitted = tasks.filter(({ status }) => status !== "Open");
const settled = submitted.filter(({ status }) => status === "Settled");

function DesktopMenu() {
  const [clock, setClock] = useState("");
  useEffect(() => {
    const format = new Intl.DateTimeFormat("en-US", { hour: "numeric", minute: "2-digit" });
    const update = () => setClock(format.format(new Date()));
    update();
    const timer = setInterval(update, 15000);
    return () => clearInterval(timer);
  }, []);
  return <div className="lv-desktop-menu" aria-hidden="true">
    <svg width="17" height="18" viewBox="0 0 20 22" fill="currentColor">
      <path d="M10 5C9.9 2.7 11.7.4 14.2 0c.3 2.2-1.7 4.9-4.2 5ZM18 7.3c-3.3 2.1-3.1 6.5.6 8.1-.6 2.2-3.1 6-4.9 6-1.3 0-2-.9-3.7-.9-1.6 0-2.5.9-3.6.9C4 21.4.9 15.7.9 11.6c0-3.7 2.1-6.1 5.2-6.1 1.4 0 2.8.9 3.8.9s2.6-1 4-1c1.6 0 3 .6 4.1 1.9Z" />
    </svg>
    <strong>Safari</strong>
    {["File", "Edit", "View", "History", "Bookmarks", "Window", "Help"].map(label => <span key={label}>{label}</span>)}
    <span className="lv-desktop-status">
      <BatteryFull size={21} /><Wifi size={16} /><Search size={14} />
      <svg width="17" height="16" viewBox="0 0 17 16" fill="currentColor">
        <rect x="1" y="1" width="15" height="6" rx="3" />
        <rect x="1" y="9" width="15" height="6" rx="3" />
        <circle cx="4" cy="4" r="2" fill="#27305a" /><circle cx="13" cy="12" r="2" fill="#27305a" />
      </svg>
      {clock}
    </span>
  </div>;
}

function CampaignPreview() {
  const [section, setSection] = useState<typeof previewSections[number]["label"]>("Overview");
  const [alaska, setAlaska] = useState(true);
  const tour = useRef<HTMLElement>(null);
  const [fullscreen, setFullscreen] = useState(false);
  useEffect(() => {
    function update() {
      setFullscreen(document.fullscreenElement === tour.current);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape" && !document.fullscreenElement) setFullscreen(false);
    }
    document.addEventListener("fullscreenchange", update);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("fullscreenchange", update);
      document.removeEventListener("keydown", escape);
    };
  }, []);

  async function toggleFullscreen() {
    if (fullscreen) {
      if (document.fullscreenElement === tour.current) await document.exitFullscreen();
      else setFullscreen(false);
      return;
    }
    if (!tour.current) return;
    setWindowState("zoomed");
    try {
      await tour.current.requestFullscreen();
    } catch {
      // Mobile browsers and embedded pages can restrict native fullscreen.
      setFullscreen(true);
    }
  }
  const [windowState, setWindowState] = useState<"open" | "closed" | "minimized" | "zoomed">("zoomed");
  const restoreSize = useRef<"open" | "zoomed">("zoomed");
  const preview = useRef<HTMLElement>(null);
  const launcher = useRef<HTMLButtonElement>(null);
  const drag = useRef({ x: 0, y: 0 });
  const hidden = windowState === "closed" || windowState === "minimized";
  const zoomed = windowState === "zoomed";
  function hide(state: "closed" | "minimized") {
    if (state === "closed") {
      setSection("Overview");
      preview.current?.style.removeProperty("--x");
      preview.current?.style.removeProperty("--y");
    }
    restoreSize.current = state === "closed" || zoomed ? "zoomed" : "open";
    setWindowState(state);
    requestAnimationFrame(() => launcher.current?.focus({ preventScroll: true }));
  }
  function toggleZoom() {
    setWindowState(zoomed ? "open" : "zoomed");
  }
  const rows = section === "Tasks" ? tasks : section === "Reviews" ? submitted : submitted.slice(-3);
  return <figure className="lv-preview-tour" id="workflow" ref={tour} data-fullscreen={fullscreen}>
    <figcaption className="lv-demo-label">
      <span>Sample campaign</span>
      {zoomed ? (
        <button type="button" onClick={toggleZoom} aria-label="Show desktop">
          <MoveDiagonal2 size={16} /><span>Show desktop</span>
        </button>
      ) : (
        <button type="button" onClick={() => setAlaska(!alaska)} aria-label={alaska ? "Switch to New Zealand" : "Switch to Alaska"}>
          <Mountain size={16} /><span>{alaska ? "Denali, Alaska" : "Aoraki, New Zealand"}</span><ChevronDown size={13} />
        </button>
      )}
      <button type="button" onClick={toggleFullscreen} aria-label={fullscreen ? "Exit full screen" : "Full screen"}>
        {fullscreen ? <Minimize size={15} /> : <Maximize size={15} />}
        <span>{fullscreen ? "Exit full screen" : "Full screen"}</span>
      </button>
    </figcaption>
    <div className="lv-preview-stage" data-wallpaper={alaska ? "denali" : "aoraki"}>
      <DesktopMenu />
      <section className="lv-preview" aria-label="Example campaign" ref={preview} inert={hidden} data-window={windowState}>
        <div className="lv-window-bar"
          onDoubleClick={event => { if (!(event.target as Element).closest("button")) toggleZoom(); }}
          onPointerDown={event => {
            if (zoomed || event.button !== 0 || (event.target as Element).closest("button")) return;
            const style = preview.current!.style;
            drag.current = { x: event.clientX - (parseFloat(style.getPropertyValue("--x")) || 0),
              y: event.clientY - (parseFloat(style.getPropertyValue("--y")) || 0) };
            event.currentTarget.setPointerCapture(event.pointerId);
          }}
          onPointerMove={event => {
            if (!event.currentTarget.hasPointerCapture(event.pointerId)) return;
            const win = preview.current!;
            const maxX = win.offsetLeft - 4;
            const maxY = win.offsetTop - 40;
            const bottom = win.parentElement!.clientHeight - win.offsetTop - win.offsetHeight - 78;
            win.style.setProperty("--x", Math.max(-maxX, Math.min(maxX, event.clientX - drag.current.x)) + "px");
            win.style.setProperty("--y", Math.max(-maxY, Math.min(bottom, event.clientY - drag.current.y)) + "px");
          }}>
          <span className="lv-window-dots">
            <button type="button" aria-label="Close preview" onClick={() => hide("closed")}><X /></button>
            <button type="button" aria-label="Minimize preview" onClick={() => hide("minimized")}><Minus /></button>
            <button type="button" aria-label={zoomed ? "Restore window size" : "Zoom preview"} onClick={toggleZoom}><MoveDiagonal2 /></button>
          </span>
          <span className="lv-safari-nav" aria-hidden="true"><PanelLeft /><ChevronDown /><ChevronLeft /><ChevronRight /></span>
          <span className="lv-safari-url" aria-hidden="true">
            <LockKeyhole size={11} />labelvault-five.vercel.app<RotateCw size={13} />
          </span>
          {fullscreen && zoomed ? (
            <button className="lv-exit-screen" type="button" onClick={toggleFullscreen} aria-label="Exit full screen">
              <Minimize size={16} /><span>Exit full screen</span>
            </button>
          ) : (
            <span className="lv-safari-tools" aria-hidden="true"><Share /><Plus /><Copy /></span>
          )}
        </div>
        <div className="lv-preview-body">
          <div className="lv-preview-nav" role="group" aria-label="Explore example campaign">
            <div><Image unoptimized src="/vault.svg" alt="" width={25} height={25} /> LabelVault</div>
            {previewSections.map(({ icon: Icon, label }) =>
              <button key={label} aria-pressed={section === label} onClick={() => setSection(label)}>
                <Icon size={16} /> {label}
              </button>)}
            <span><span className="lv-solana-mark" aria-hidden="true"><i /><i /><i /></span> Solana workflow</span>
          </div>
          <div className="lv-preview-main">
            <div className="lv-preview-heading">
              <h2>Product review sentiment</h2>
              <span className="lv-preview-funded"><i /> Funded</span>
            </div>
            <dl className="lv-preview-stats">
              <div><dt><LockKeyhole size={14} /> Initial deposit</dt><dd>{solAmount(sample.totalDeposit)} <small>SOL</small></dd></div>
              <div><dt><ListChecks size={15} /> Submitted</dt><dd>{submitted.length} <small>/ {sample.taskCount}</small></dd></div>
              <div><dt><CircleCheck size={14} /> Settled</dt><dd>{settled.length} <small>/ {sample.taskCount}</small></dd></div>
            </dl>
            <div className="lv-progress" aria-hidden="true">
              {tasks.map(({ id, status }) => <i key={id} data-status={status} />)}
            </div>
            <div className="lv-preview-detail" key={section} tabIndex={0} aria-label={section + " details"} role="region">
              {section === "Escrow" ? <>
                <h3>Initial deposit per task</h3>
                <dl>{([
                  ["Labeller reward", sample.trainerReward], ["Reviewer reserve", sample.reviewFee * 3n],
                  ["Treasury", sample.treasuryShare], ["Buyback", sample.buybackShare],
                ] as const).map(([label, amount]) => <div className="lv-example-row" key={label}>
                  <dt>{label}</dt><dd>{solAmount(amount)} SOL</dd>
                </div>)}</dl>
              </> : <>
                <h3>{section === "Overview" ? "Recent submissions" : section === "Reviews" ? "Review results" : "All tasks"}</h3>
                <ol className="lv-tour-tasks">{rows.map(({ id, prompt, status, label }) => (
                  <li key={id}>
                    <details name="tour-task">
                      <summary className="lv-example-row">
                        <span>#{id}</span>
                        <span>{prompt}</span>
                        <span data-status={status}>{section === "Reviews" ? "2 approvals" : status}</span>
                        <ChevronDown size={14} aria-hidden="true" />
                      </summary>
                      <div className="lv-tour-answer">
                        <strong>{label ? label + " · 2 approvals" : "Awaiting a label"}</strong>
                        <span>{status === "Settled" ? solAmount(sample.trainerReward) + " SOL paid to the labeller as wrapped SOL."
                          : status === "Accepted" ? "The owner has 72 hours from acceptance to veto this label."
                          : "An authorized labeller can submit a response."}</span>
                      </div>
                    </details>
                  </li>
                ))}</ol>
              </>}
            </div>
          </div>
        </div>
      </section>
      <DesktopDock launcher={launcher} running={windowState !== "closed"} onOpen={() => setWindowState(restoreSize.current)} />
    </div>
  </figure>;
}

function CampaignFacts() {
  return <dl className="lv-facts" aria-label="Campaign rules">
    <div><dt>Prompts per campaign</dt><dd>Up to {MAX_TASKS}</dd></div>
    <div><dt>Reviewers must agree</dt><dd>2 of 3</dd></div>
    <div><dt>Owner veto window</dt><dd>72 hours</dd></div>
    <div><dt>Settled label export</dt><dd>JSONL <FileJson size={22} /></dd></div>
  </dl>;
}

function About() {
  return <section className="lv-about lv-home-section" id="about" aria-labelledby="about-title">
    <div>
      <span className="lv-overline"><Tags size={16} /> About LabelVault</span>
      <h2 id="about-title">How a customer review becomes training data.</h2>
      <p className="lv-lead">A shopper writes, “The replacement arrived a day early and works perfectly.” To teach a model how to recognize sentiment, an AI team needs a person to interpret that feedback and someone else to check the result.</p>
      <p className="lv-lead">LabelVault connects the team, labellers and reviewers in one campaign. A Solana program holds the budget before anyone starts work.</p>
    </div>
    <ol className="lv-label-path">
      <li>
        <span><MessageSquareText size={20} /></span>
        <div>
          <h3>A labeller explains the label</h3>
          <p>The labeller chooses “positive” and points to the early delivery and the working replacement. Their wallet signs the submission.</p>
        </div>
      </li>
      <li>
        <span><ShieldCheck size={20} /></span>
        <div>
          <h3>Reviewers decide independently</h3>
          <p>Two matching votes decide the verdict. If the first two reviewers disagree, a third breaks the tie. The two approving reviewers can claim fees after the answer settles.</p>
        </div>
      </li>
      <li>
        <span><Fingerprint size={20} /></span>
        <div>
          <h3>The team gets a traceable record</h3>
          <p>The owner has 72 hours to reject an accepted answer with a reason. Once the window closes, settlement pays the labeller and unlocks the full answer for export with its Solana address and fingerprint.</p>
        </div>
      </li>
    </ol>
  </section>;
}

function RoleExample({ role }: { role: (typeof roles)[number]["id"] }) {
  return <div className="lv-role-art">
    <span className="sr-only">Example campaign</span>
    {role === "organizations" && (
      <div className="lv-escrow-slip">
        <div><LockKeyhole size={14} />Initial deposit</div>
        <strong>{solAmount(sample.totalDeposit)} <small>SOL</small></strong>
        <div className="lv-task-bars" aria-hidden="true">
          {tasks.map(task => <i key={task.id} />)}
        </div>
        <span>{sample.taskCount} tasks × {solAmount(sample.pricePerTask)} SOL</span>
      </div>
    )}
    {role === "trainers" && (
      <div className="lv-annotation">
        <q>{tasks[0].prompt}</q>
        <span><Tags size={14} />{tasks[0].label}</span>
      </div>
    )}
    {role === "reviewers" && (
      <div className="lv-verdict">
        <div>{["Reviewer A", "Reviewer B"].map(label =>
          <span key={label}><Check size={14} strokeWidth={2.5} />{label}</span>
        )}</div>
        <svg aria-hidden="true" width="44" height="54" viewBox="0 0 44 54" fill="none" stroke="currentColor">
          <path d="M0 1H10Q20 1 20 11V17Q20 27 30 27H44M0 53H10Q20 53 20 43V37Q20 27 30 27" />
          <circle cx="43" cy="27" r="2" fill="currentColor" />
        </svg>
        <strong><ShieldCheck size={22} />Accepted</strong>
      </div>
    )}
  </div>;
}

function CampaignRoles() {
  return <section id="roles" className="lv-roles lv-home-section" aria-labelledby="roles-title">
    <div className="lv-roles-intro">
      <div>
        <span className="lv-overline"><Layers3 size={16} /> Campaign roles</span>
        <h2 id="roles-title">One campaign, three roles.</h2>
      </div>
      <p className="lv-lead">Use the same wallet for different roles across campaigns. Within one campaign, the owner, labellers and reviewers use separate wallets.</p>
    </div>
    <div className="lv-role-grid">
      {roles.map(({ id, title, description, steps, action, href }) => (
        <article key={id} id={id} className="lv-role" aria-labelledby={id + "-title"}>
          <RoleExample role={id} />
          <h3 id={id + "-title"}>{title}</h3>
          <p>{description}</p>
          <ol>{steps.map(step => <li key={step}>{step}</li>)}</ol>
          <Link className="button outline" href={href}>{action}<ArrowRight size={16} /></Link>
        </article>
      ))}
    </div>
  </section>;
}

function Pricing() {
  const [count, setCount] = useState(sample.taskCount);
  const quote = campaignFunding(sampleReward, count, demoShares);
  const allocations = [
    ["Labeller reward", demoShares.trainerBps, quote.trainerReward],
    ["Reviewer reserve", demoShares.reviewerBps, quote.reviewFee * 3n],
    ["Treasury", demoShares.treasuryBps, quote.treasuryShare],
    ["Buyback", demoShares.buybackBps, quote.buybackShare],
  ] as const;
  return <section className="lv-pricing lv-home-section" id="pricing" aria-labelledby="price-title">
    <div>
      <span className="lv-overline"><LockKeyhole size={15} /> Escrow calculator</span>
      <h2 id="price-title">Plan your budget.</h2>
      <p className="lv-lead">Estimate the escrow deposit for a reward of 0.002 SOL per settled task. Set your reward in Devnet SOL when you fund the campaign.</p>
      <div className="lv-slider">
        <label htmlFor="task-count">Number of tasks <strong>{count}</strong></label>
        <input id="task-count" type="range" min={1} max={MAX_TASKS} value={count} onChange={e => setCount(e.target.valueAsNumber)} />
        <div><span>1</span><span>{MAX_TASKS}</span></div>
      </div>
    </div>
    <div className="lv-estimate">
      <div aria-live="polite" aria-atomic="true">
        <span>Estimated deposit</span>
        <strong>{solAmount(quote.totalDeposit)} <small>SOL</small></strong>
        <p>{count} {count === 1 ? "task" : "tasks"} × {solAmount(quote.pricePerTask)} SOL per task</p>
      </div>
      <div className="lv-split" aria-hidden="true">{allocations.map(([name, bps]) => <i key={name} style={{ flex: bps }} />)}</div>
      <dl className="lv-receipt">
        {allocations.map(([name, bps, amount]) => <div key={name}><dt>{name} <span>{bps / 100}%</span></dt><dd>{solAmount(amount)} SOL</dd></div>)}
      </dl>
      <p>After settlement, each approving reviewer can claim {solAmount(quote.reviewFee)} SOL. The owner can withdraw the remaining {solAmount(quote.reviewFee)} SOL from the reviewer reserve per task.</p>
      <Link className="text-button" href="/wallet?new=1">Create campaign <ArrowUpRight size={16} /></Link>
    </div>
  </section>;
}

export function Landing() {
  return <>
    <section className="lv-hero">
      <div className="lv-hero-intro">
        <div className="lv-hero-copy">
          <div className="lv-network-label"><span className="lv-solana-mark" aria-hidden="true"><i /><i /><i /></span> Solana Devnet</div>
          <h1>AI training data,<em>verified by people.</em></h1>
          <p>Fund a campaign in escrow. Get human labels checked by independent reviewers and pay for accepted work on Solana.</p>
          <div className="actions lv-hero-actions">
            <Link className="button primary" href="/wallet?new=1">Create campaign <ArrowUpRight size={17} /></Link>
            <a className="button outline" href="#roles">Explore roles <ArrowDown size={16} /></a>
          </div>
        </div>
        <AnswerPrint review={tasks[0].prompt} />
      </div>
    </section>
    <CampaignFacts />
    <CampaignRoles />
    <CampaignPreview />
    <About />
    <Pricing />
    <section className="lv-faq lv-home-section" id="faq" aria-labelledby="faq-title">
      <div><span className="lv-overline"><MessageSquareText size={15} /> FAQ</span><h2 id="faq-title">Before you start</h2></div>
      <div>{questions.map(([question, answer]) => <details key={question}>
        <summary>{question}<ChevronDown size={17} /></summary><p>{answer}</p>
      </details>)}</div>
    </section>
    <section className="lv-home-end" aria-label="Get started">
      <h2>Ready to label your first dataset?</h2>
      <div className="actions">
        <Link className="button primary" href="/wallet?new=1">Create campaign <ArrowRight size={16} /></Link>

      </div>
    </section>
  </>;
}
