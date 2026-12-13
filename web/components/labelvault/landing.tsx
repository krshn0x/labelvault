import { useState } from "react";
import {
  ArrowRight, ArrowUpRight, Check, ChevronDown, CirclePlay, ClipboardCheck, Clock3, Database,
  FileCheck2, Fingerprint, Layers3, LockKeyhole, MessageSquareText, RotateCcw, ShieldCheck, Wallet,
} from "lucide-react";
import { MAX_TASKS } from "@/shared/dataset";
import { campaignFunding } from "@/shared/funding";
import { formatScaledUnits, type WorkspaceSeat } from "./types";

type Enter = (seat: WorkspaceSeat, create?: boolean) => void;

const roles = [
  { seat: "My campaigns", name: "Organizations", title: "Build a dataset", icon: Database, action: "Create a campaign",
    steps: ["Import CSV or JSONL, or type your prompts.", "Set a reward and fund every task upfront.", "Check accepted work during the approval window.", "Export settled answers with their fingerprints."] },
  { seat: "Campaigns", name: "Trainers", title: "Label a task", icon: Layers3, action: "Find tasks",
    steps: ["Browse campaigns with funds in escrow.", "Read the prompt and write your answer.", "Sign the submission with your wallet.", "Track the verdict and your reward through settlement."] },
  { seat: "Review desk", name: "Reviewers", title: "Check the work", icon: ClipboardCheck, action: "Open review desk",
    steps: ["Request reviewer access from the admin.", "Read the prompt alongside the answer.", "Vote, give a rating from 1 to 5 and explain it.", "Claim a fee when your vote matches the verdict."] },
] satisfies { seat: WorkspaceSeat; name: string; title: string; steps: string[]; action: string; icon: typeof Database }[];

const questions = [
  ["Do I need a wallet to try LabelVault?", "You can try the example and estimate a budget here without signing anything. To open the workspace, connect a Solana wallet and sign a one-time message. Funding, submissions and votes each require a separate transaction."],
  ["What can I upload?", "Add up to " + MAX_TASKS + " text prompts per campaign. Use a CSV column named prompt, a prompt field on each JSONL line, or paste one prompt per line. The import screen points out rows that need fixing."],
  ["What if the reviewers disagree?", "A third reviewer breaks the tie. Two matching votes decide whether the answer passes. Trainers cannot review their own submissions. Only the two reviewers who match the verdict can claim fees, even when they reject an answer."],
  ["Can an owner reject an accepted answer?", "Yes. The owner can preview the answer and reject it with a reason before the window closes. The demo uses 72 hours from acceptance. After that, anyone can submit the settlement transaction for an eligible answer. The owner can then export the full answer."],
  ["What happens to unused funds?", "Closing stops new submissions and releases the budget for untouched tasks. The owner can withdraw released funds. Escrow keeps enough to cover outstanding reviews, claims and settlements."],
  ["What does Solana record?", "The program records campaign terms, votes, token transfers and fingerprints of the content. The app stores prompts, answers and notes off-chain. Each settled JSONL record includes the submission address and answer fingerprint so you can check it against the on-chain record."],
];

const demoShares = { trainerBps: 4000, reviewerBps: 3000, treasuryBps: 1500, buybackBps: 1500 };
const unit = 1_000_000n;
const sample = campaignFunding(unit, 10, demoShares);
function tokens(value: bigint) {
  const [whole, fraction = ""] = formatScaledUnits(value, 6).split(".");
  return whole + "." + fraction.padEnd(2, "0");
}

function CampaignPreview() {
  return <div className="lv-preview-stage">
    <section className="lv-preview" aria-label="Example campaign">
      <div className="lv-preview-top"><span><Database size={15} /> EXAMPLE CAMPAIGN</span><span className="lv-preview-funded"><i /> Funded</span></div>
      <div className="lv-preview-body">
        <h2>Product review sentiment</h2>
        <p>Classify customer feedback as positive, neutral or negative.</p>
        <div className="lv-preview-metrics">
          <div><span>Escrow deposit</span><strong>{tokens(sample.totalDeposit)} <small>TEST</small></strong></div>
          <div><span>Trainer reward</span><strong>{tokens(unit)} <small>TEST / task</small></strong></div>
        </div>
        <div className="lv-preview-count"><span>Task progress</span><strong>6 of 10 submitted</strong></div>
        <div className="lv-preview-progress" aria-hidden="true">{Array.from({ length: 10 }, (_, i) => <i key={i} />)}</div>
        <div className="lv-preview-key"><span>4 settled</span><span>2 accepted</span><span>4 open</span></div>
        <div className="lv-preview-checks">
          <div><ShieldCheck size={15} /><span>Task 06</span><strong>2 approvals</strong></div>
          <div><Clock3 size={15} /><span>Owner review</span><strong>41h 20m left</strong></div>
        </div>
      </div>
    </section>
  </div>;
}

const stages = [
  ["Label the feedback", "Choose the sentiment that best describes the customer’s experience."],
  ["Compare the votes", "Two independent reviewers check the label. If they disagree, a third decides."],
  ["Follow the funds", "See what the trainer earns, what reviewers can claim and what the owner gets back."],
];
const labels = ["Positive", "Neutral", "Negative"] as const;
const feedback = "The replacement arrived a day early and works perfectly. I’d happily buy it again.";

function Walkthrough() {
  const [step, setStep] = useState(0);
  const [choice, setChoice] = useState<typeof labels[number]>("Positive");
  const accepted = choice === "Positive";
  const fees = 2n * sample.reviewFee;
  const settlement = accepted ? sample.trainerReward + sample.treasuryShare + sample.buybackShare : 0n;
  return <section className="lv-tour lv-home-section" id="workflow" aria-labelledby="tour-title">
    <div>
      <span className="lv-overline"><CirclePlay size={16} /> Interactive example</span>
      <h2 id="tour-title">Try one task.</h2>
      <p className="lv-lead">Follow a single product review from a customer’s words to a training label. No wallet required.</p>
      <div className="lv-tour-steps" role="group" aria-label="Example stages">
        {stages.map(([title, copy], i) => <button key={title} onClick={() => setStep(i)} aria-pressed={step === i} aria-controls="example-panel">
          <span>0{i + 1}</span><span><strong>{title}</strong><small>{copy}</small></span>
        </button>)}
      </div>
    </div>
    <div className="lv-demo-stage">
      <div className="lv-demo-panel" id="example-panel">
        <div className="lv-demo-bar"><span><Layers3 size={16} /> Sentiment · Task 06</span><span>Simulation</span></div>
        <div className="lv-demo-body" aria-live="polite">
          {step === 0 ? <>
            <span className="lv-overline"><MessageSquareText size={15} /> Customer review</span>
            <blockquote>“{feedback}”</blockquote>
            <fieldset>
              <legend>How does the customer feel?</legend>
              <div className="lv-sentiment">{labels.map(label => <label key={label}>
                <input type="radio" name="sentiment" checked={choice === label} onChange={() => setChoice(label)} />{label}
              </label>)}</div>
            </fieldset>
          </> : step === 1 ? <>
            <span className="lv-overline">Your label · {choice}</span>
            <h3>{accepted ? "Both reviewers approve." : "Both reviewers reject."}</h3>
            <div className="lv-votes">
              <p><strong>Reviewer 01 · {accepted ? "5/5" : "2/5"}</strong>The customer praises the early delivery and the replacement.</p>
              <p><strong>Reviewer 02 · {accepted ? "5/5" : "1/5"}</strong>“I’d happily buy it again” signals positive sentiment.</p>
            </div>
          </> : <>
            <span className="lv-overline"><FileCheck2 size={16} /> {accepted ? "Settled after 72 hours" : "Rejected at review"}</span>
            <h3>{accepted ? "Ready for export." : "Excluded from export."}</h3>
            <dl className="lv-receipt">
              <div><dt>Trainer</dt><dd>{tokens(accepted ? unit : 0n)} TEST</dd></div>
              <div><dt>Two matching reviewers</dt><dd>{tokens(fees)} TEST</dd></div>
              <div><dt>Treasury + buyback</dt><dd>{tokens(accepted ? sample.treasuryShare + sample.buybackShare : 0n)} TEST</dd></div>
              <div><dt>Released to owner</dt><dd>{tokens(sample.pricePerTask - settlement - fees)} TEST</dd></div>
            </dl>
          </>}
        </div>
        <div className="lv-demo-actions">
          <span>{step === 0 ? "1.00 TEST reward" : step === 1 ? "2 matching votes" : "2.50 TEST deposit"}</span>
          <button className="button primary" onClick={() => setStep((step + 1) % stages.length)}>
            {["See review", "See payout", "Try again"][step]}{step === 2 ? <RotateCcw size={15} /> : <ArrowRight size={15} />}
          </button>
        </div>
      </div>
    </div>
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
      <p className="lv-lead">Set the trainer reward and the number of tasks to see how much you’d lock in escrow. This example uses the demo split and TEST tokens.</p>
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
      <p>Each matching reviewer can claim {tokens(quote.reviewFee)} TEST. Two votes decide the verdict, so {tokens(quote.reviewFee)} TEST of the reserve returns to the owner per reviewed task.</p>
      <button className="text-button" onClick={() => onEnter("My campaigns", true)}>Start a new campaign <ArrowUpRight size={16} /></button>
    </div>
  </section>;
}

export function Landing({ onEnter }: { onEnter: Enter }) {
  return <>
    <section className="lv-hero">
      <div className="lv-hero-grid" aria-hidden="true" />
      <div className="lv-hero-copy">
        <div className="lv-hero-kicker"><i /> AI TRAINING DATA ON SOLANA</div>
        <h1>Fund data labeling<br className="lv-desktop-break" /> with <em>Solana escrow.</em></h1>
        <p>Turn raw text into reviewed training data. Fund tasks upfront, get two independent votes on each answer and pay trainers when the work settles.</p>
        <div className="actions lv-hero-actions">
          <button className="button lv-lime" onClick={() => onEnter("My campaigns", true)}>Create a campaign <ArrowRight size={17} /></button>
          <a className="button lv-ghost" href="#workflow"><CirclePlay size={17} /> Try a task</a>
        </div>
      </div>
      <CampaignPreview />
      <div className="lv-hero-strip">
        <span><LockKeyhole size={16} /> Fully funded tasks</span>
        <span><ShieldCheck size={16} /> Two matching votes</span>
        <span><Wallet size={16} /> Wallet payouts</span>
        <span><Fingerprint size={16} /> Verifiable JSONL exports</span>
      </div>
    </section>
    <Walkthrough />
    <section className="lv-roles lv-home-section" id="roles" aria-labelledby="roles-title">
      <div className="lv-section-heading">
        <div><span className="lv-overline"><Layers3 size={15} /> Workspace</span><h2 id="roles-title">Choose how you contribute</h2></div>
        <p>Use the same wallet to switch roles. Reviewer access requires admin approval, and you can’t review your own work.</p>
      </div>
      <div className="lv-role-grid">
        {roles.map(({ seat, name, title, steps, action, icon: Icon }) => <article className="lv-role" key={seat}>
          <div className="lv-role-icon"><Icon size={21} /></div>
          <span className="lv-role-name">For {name.toLowerCase()}</span>
          <h3>{title}</h3>
          <ul>{steps.map(text => <li key={text}><Check size={15} />{text}</li>)}</ul>
          <button className="text-button" onClick={() => onEnter(seat, seat === "My campaigns")}>{action} <ArrowRight size={16} /></button>
        </article>)}
      </div>
    </section>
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
