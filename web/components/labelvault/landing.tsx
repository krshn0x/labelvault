import Image from "next/image";
import { DesktopDock } from "./desktop-dock";
import { AnswerPrint } from "./answer-print";
import { useEffect, useRef, useState } from "react";
import {
  BatteryFull, ChevronLeft, Copy, Mountain, Minus, PanelLeft, Plus, RotateCw, Share, MoveDiagonal2, Search, Wifi, X,
  ArrowRight, ArrowUpRight, ChevronDown, ChevronRight, CircleCheck, ClipboardCheck, Database,
  FileJson, Fingerprint, Layers3, LayoutDashboard, ListChecks, LockKeyhole, MessageSquareText, ShieldCheck, Tags, Wallet, ZoomIn,
} from "lucide-react";
import { MAX_TASKS } from "@/shared/dataset";
import { campaignFunding } from "@/shared/funding";
import { formatScaledUnits, type WorkspaceSeat } from "./types";

type Enter = (seat: WorkspaceSeat, create?: boolean) => void;

const roles = [
  {
    id: "organizations",
    seat: "My campaigns",
    icon: Database,
    title: "Fund a dataset in one transaction.",
    description: "Upload a CSV or JSONL file and set the reward per task. Check the full escrow deposit and fee breakdown before you sign.",
    detail: "Track submissions as they arrive, then export settled answers with their on-chain fingerprints.",
    action: "Create a campaign",
    screenshot: "funding",
    width: 1114,
    height: 788,
    alt: "Deposit review for 10 tasks showing the trainer reward, reviewer fee, treasury and buyback amounts.",
  },
  {
    id: "trainers",
    seat: "Campaigns",
    icon: Layers3,
    title: "Turn feedback into training data.",
    description: "Browse funded tasks and ask the campaign owner to approve your trainer wallet. Choose a prompt, write your label, and explain the evidence behind it.",
    detail: "Sign your answer and follow the review. When the answer settles, your wallet receives the reward.",
    action: "Find tasks",
    screenshot: "labeling",
    width: 1124,
    height: 886,
    alt: "An open task with a customer review and a trainer’s positive sentiment label and explanation.",
  },
  {
    id: "reviewers",
    seat: "Review desk",
    icon: ClipboardCheck,
    title: "Review the work behind each label.",
    description: "Compare the prompt with the trainer’s answer. Approve or reject the work, rate it from 1 to 5, and leave a note explaining your judgment.",
    detail: "Request reviewer access with your wallet. Once an admin approves you, the review queue shows eligible submissions from other trainers.",
    action: "Open review desk",
    screenshot: "review",
    width: 1124,
    height: 1602,
    alt: "Review desk showing the original prompt, the trainer’s answer, an approval, a rating of five out of five and a review note.",
  },
] as const;

const questions = [
  ["What kinds of data can I label?", "LabelVault supports text prompts and written answers. You can ask trainers to classify a product review, route a support ticket to the right team, or compare two replies and explain which one better answers a question."],
  ["Do I need a wallet to try LabelVault?", "You can browse the workspace screenshots and estimate a budget here without signing anything. To open the workspace, connect a Solana wallet and sign a one-time message. Funding, submissions and votes each require a separate transaction."],
  ["What can I upload?", "Add up to " + MAX_TASKS + " text prompts per campaign. Use a CSV column named prompt, a prompt field on each JSONL line, or paste one prompt per line. The import screen points out rows that need fixing."],
  ["What if the reviewers disagree?", "A third reviewer breaks the tie. Two matching votes decide whether the answer passes. Trainers cannot review their own submissions. The two approving reviewers earn fees after accepted work settles. Rejected work pays no fees and returns the task budget to its owner."],
  ["Can an owner reject an accepted answer?", "Yes. The owner can preview the answer and reject it with a reason before the window closes. The demo uses 72 hours from acceptance. After that, anyone can submit the settlement transaction for an eligible answer. The owner can then export the full answer."],
  ["What happens to unused funds?", "Closing stops new submissions and releases the budget for untouched tasks. The owner can withdraw released funds. Unreviewed submissions have a 72-hour deadline. After it passes, anyone can expire the submission and release its budget. Escrow continues to reserve accepted rewards and earned fees."],
  ["What does Solana record?", "The program records campaign terms, votes, token transfers and fingerprints of the content. The app stores prompts, answers and notes off-chain. Each settled JSONL record includes the submission address and answer fingerprint so you can check it against the on-chain record."],
];

const demoShares = { trainerBps: 4000, reviewerBps: 3000, treasuryBps: 1500, buybackBps: 1500 };
const unit = 1_000_000n;

function tokens(value: bigint) {
  const [whole, fraction = ""] = formatScaledUnits(value, 6).split(".");
  return whole + "." + fraction.padEnd(2, "0");
}

const previewSections = [
  { label: "Overview", icon: LayoutDashboard },
  { label: "Tasks", icon: ListChecks },
  { label: "Reviews", icon: ShieldCheck },
  { label: "Escrow", icon: Wallet },
] as const;

const exampleTasks = [
  ["The replacement arrived a day early and works perfectly.", "Settled"],
  ["Easy to set up, but the battery barely lasts an hour.", "Settled"],
  ["I ordered the black case and received the blue one.", "Settled"],
  ["The fabric feels soft and the fit is just right.", "Settled"],
  ["The new update fixed my connection issues.", "Accepted"],
  ["The box was damaged, but the headphones work.", "Accepted"],
  ["Shipping took two weeks longer than promised.", "Open"],
  ["This is my third order from this store.", "Open"],
  ["The guide was clear and easy to follow.", "Open"],
  ["It stopped charging after three days.", "Open"],
] as const;
const tasks = exampleTasks.map(([prompt, status], i) => ({
  id: String(i + 1).padStart(2, "0"), prompt, status,
}));
const sample = campaignFunding(unit, tasks.length, demoShares);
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
  const [windowState, setWindowState] = useState<"open" | "closed" | "minimized" | "zoomed">("open");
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
    setWindowState(state);
    launcher.current?.focus({ preventScroll: true });
  }
  function toggleZoom() {
    setWindowState(zoomed ? "open" : "zoomed");
  }
  const rows = section === "Tasks" ? tasks : section === "Reviews" ? submitted : submitted.slice(-3);
  return <figure>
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
          <span className="lv-safari-tools" aria-hidden="true"><Share /><Plus /><Copy /></span>
        </div>
        <div className="lv-preview-body">
          <div className="lv-preview-nav" role="group" aria-label="Explore example campaign">
            <div><Image unoptimized src="/vault.svg" alt="" width={25} height={25} /> LabelVault</div>
            {previewSections.map(({ icon: Icon, label }) =>
              <button key={label} aria-pressed={section === label} onClick={() => setSection(label)}>
                <Icon size={16} /> {label}
              </button>)}
            <span><span className="lv-solana-mark" aria-hidden="true"><i /><i /><i /></span> Solana Devnet</span>
          </div>
          <div className="lv-preview-main">
            <div className="lv-preview-heading">
              <h2>Product review sentiment</h2>
              <span className="lv-preview-funded"><i /> Funded</span>
            </div>
            <dl className="lv-preview-stats">
              <div><dt><LockKeyhole size={14} /> Initial deposit</dt><dd>{tokens(sample.totalDeposit)} <small>TEST</small></dd></div>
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
                  ["Trainer reward", sample.trainerReward], ["Reviewer reserve", sample.reviewFee * 3n],
                  ["Treasury", sample.treasuryShare], ["Buyback", sample.buybackShare],
                ] as const).map(([label, amount]) => <div className="lv-example-row" key={label}>
                  <dt>{label}</dt><dd>{tokens(amount)} TEST</dd>
                </div>)}</dl>
              </> : <>
                <h3>{section === "Overview" ? "Recent submissions" : section === "Reviews" ? "Review results" : "All tasks"}</h3>
                <ol>{rows.map(({ id, prompt, status }) => (
                  <li className="lv-example-row" key={id}>
                    <span>#{id}</span>
                    <span title={prompt}>{prompt}</span>
                    <span data-status={status}>{section === "Reviews" ? "2 approvals" : status}</span>
                  </li>
                ))}</ol>
              </>}
            </div>
          </div>
        </div>
      </section>
      <DesktopDock launcher={launcher} running={windowState !== "closed"} onOpen={() => setWindowState("open")} />
    </div>
    <figcaption className="lv-demo-label">
      <span>Devnet example</span>
      <button onClick={() => setAlaska(!alaska)} title={alaska ? "Switch to New Zealand" : "Switch to Alaska"}>
        <Mountain size={15} />{alaska ? "Denali, Alaska" : "Aoraki, New Zealand"}<ChevronDown size={13} />
      </button>
    </figcaption>
  </figure>;
}

function CampaignFacts() {
  return <dl className="lv-facts" aria-label="Demo campaign rules">
    <div><dt>Prompts per campaign</dt><dd>Up to {MAX_TASKS}</dd></div>
    <div><dt>Reviewers must agree</dt><dd>2 of 3</dd></div>
    <div><dt>Owner approval window</dt><dd>72 hours</dd></div>
    <div><dt>Settled label export</dt><dd>JSONL <FileJson size={22} /></dd></div>
  </dl>;
}

function About() {
  return <section className="lv-about lv-home-section" id="about" aria-labelledby="about-title">
    <div>
      <span className="lv-overline"><Tags size={16} /> About LabelVault</span>
      <h2 id="about-title">How a customer review becomes training data.</h2>
      <p className="lv-lead">A shopper writes, “The replacement arrived a day early and works perfectly.” To teach a model how to recognize sentiment, an AI team needs a person to interpret that feedback and someone else to check the result.</p>
      <p className="lv-lead">LabelVault connects the team, trainers and reviewers in one campaign. A Solana program holds the budget before anyone starts work.</p>
    </div>
    <ol className="lv-label-path">
      <li>
        <span><MessageSquareText size={20} /></span>
        <div>
          <h3>A trainer explains the label</h3>
          <p>The trainer chooses “positive” and points to the early delivery and the working replacement. Their wallet signs the submission.</p>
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
          <p>The owner has 72 hours to reject an accepted answer with a reason. Once the window closes, settlement pays the trainer and unlocks the full answer for export with its Solana address and fingerprint.</p>
        </div>
      </li>
    </ol>
  </section>;
}

function ProductTour({ onEnter }: { onEnter: Enter }) {
  return <section id="workflow" className="lv-home-section" aria-label="Workspace screenshots">
    {roles.map(({ id, seat, title, description, detail, icon: Icon, action, screenshot, alt, width, height }) => (
      <article className="lv-tour lv-home-section" key={id} id={id} aria-labelledby={id + "-title"}>
        <div className="lv-tour-copy">
          <span className="lv-overline"><Icon size={16} /> For {id}</span>
          <h2 id={id + "-title"}>{title}</h2>
          <p className="lv-lead">{description}</p>
          <p className="lv-lead">{detail}</p>
          <button className="button primary" onClick={() => onEnter(seat, seat === "My campaigns")}>
            {action} <ArrowRight size={16} />
          </button>
        </div>
        <a className="lv-screen" href={`/tour/${screenshot}.png`} target="_blank" rel="noreferrer"
          aria-label={`Open full-size screenshot for ${id} in a new tab`}>
          <span className="lv-screen-caption">
            <span><Icon size={16} /> {seat === "Campaigns" ? "Find work" : seat}</span>
            <span>Example data <ZoomIn size={16} /></span>
          </span>
          <Image unoptimized src={`/tour/${screenshot}.png`} alt={alt} width={width} height={height} />
        </a>
      </article>
    ))}
  </section>;
}

function Pricing({ onEnter }: { onEnter: Enter }) {
  const [count, setCount] = useState(sample.taskCount);
  const [reward, setReward] = useState(1);
  const quote = campaignFunding(BigInt(reward * Number(unit)), count, demoShares);
  const allocations = [
    ["Trainer reward", demoShares.trainerBps, quote.trainerReward],
    ["Reviewer reserve", demoShares.reviewerBps, quote.reviewFee * 3n],
    ["Treasury", demoShares.treasuryBps, quote.treasuryShare],
    ["Buyback", demoShares.buybackBps, quote.buybackShare],
  ] as const;
  return <section className="lv-pricing lv-home-section" id="pricing" aria-labelledby="price-title">
    <div>
      <span className="lv-overline"><LockKeyhole size={15} /> Escrow calculator</span>
      <h2 id="price-title">Plan your budget.</h2>
      <p className="lv-lead">Choose a task count and reward to estimate the deposit using the demo’s TEST tokens.</p>
      <div className="lv-slider">
        <label htmlFor="task-count">Number of tasks <strong>{count}</strong></label>
        <input id="task-count" type="range" min={1} max={MAX_TASKS} value={count} onChange={e => setCount(e.target.valueAsNumber)} />
        <div><span>1</span><span>{MAX_TASKS}</span></div>
      </div>
      <fieldset>
        <legend>Trainer reward per settled task</legend>
        <div className="lv-rewards">{[0.5, 1, 2, 5].map(value => <button key={value} onClick={() => setReward(value)} aria-pressed={value === reward}>{value.toFixed(2)} TEST</button>)}</div>
      </fieldset>
    </div>
    <div className="lv-estimate">
      <div aria-live="polite" aria-atomic="true">
        <span>Estimated deposit</span>
        <strong>{tokens(quote.totalDeposit)} <small>TEST</small></strong>
        <p>{count} {count === 1 ? "task" : "tasks"} × {tokens(quote.pricePerTask)} TEST per task</p>
      </div>
      <div className="lv-split" aria-hidden="true">{allocations.map(([name, bps]) => <i key={name} style={{ flex: bps }} />)}</div>
      <dl className="lv-receipt">
        {allocations.map(([name, bps, amount]) => <div key={name}><dt>{name} <span>{bps / 100}%</span></dt><dd>{tokens(amount)} TEST</dd></div>)}
      </dl>
      <p>After settlement, each approving reviewer can claim {tokens(quote.reviewFee)} TEST. The owner can withdraw the remaining {tokens(quote.reviewFee)} TEST from the reviewer reserve per task.</p>
      <button className="text-button" onClick={() => onEnter("My campaigns", true)}>Start a new campaign <ArrowUpRight size={16} /></button>
    </div>
  </section>;
}

export function Landing({ onEnter }: { onEnter: Enter }) {
  return <>
    <section className="lv-hero">
      <div className="lv-hero-intro">
        <div className="lv-hero-copy">
          <h1>Data labeling, <em>paid on Solana.</em></h1>
          <p>Fund AI labeling tasks in escrow. Reviewers check each answer. You can verify its fingerprint on Solana.</p>
          <div className="actions lv-hero-actions">
            <button className="button primary" onClick={() => onEnter("My campaigns", true)}>Create a campaign <ArrowUpRight size={17} /></button>
            <button className="button outline" onClick={() => onEnter("Campaigns")}>Find tasks <ArrowRight size={16} /></button>
          </div>
        </div>
        <AnswerPrint review={tasks[0].prompt} />
      </div>
      <CampaignPreview />
    </section>
    <CampaignFacts />
    <About />
    <ProductTour onEnter={onEnter} />
    <Pricing onEnter={onEnter} />
    <section className="lv-faq lv-home-section" id="faq" aria-labelledby="faq-title">
      <div><span className="lv-overline"><MessageSquareText size={15} /> FAQ</span><h2 id="faq-title">Before you start</h2></div>
      <div>{questions.map(([question, answer]) => <details key={question}>
        <summary>{question}<ChevronDown size={17} /></summary><p>{answer}</p>
      </details>)}</div>
    </section>
    <section className="lv-home-end" aria-label="Get started">
      <h2>Ready to label your first dataset?</h2>
      <div className="actions">
        <button className="button primary" onClick={() => onEnter("My campaigns", true)}>Create a campaign <ArrowRight size={16} /></button>
        <button className="button outline" onClick={() => onEnter("Campaigns")}>Find tasks</button>
      </div>
    </section>
  </>;
}
