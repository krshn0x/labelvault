"use client";

import { useEffect, useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, Check, ChevronRight, ClipboardCheck, Clock3, Download, FileText, Fingerprint,
  Layers3, LockKeyhole, RotateCcw, ShieldCheck, X } from "lucide-react";
import { CampaignForm } from "./campaign-form";
import { answerFingerprint, campaignBalance, exportDataset, initialCampaigns, makeCampaign,
  submitAnswer, vote, type CampaignInput, type DemoCampaign, type DemoTask, type DemoRole } from "./demo-model";
import { formatScaledUnits, type WorkspaceSeat } from "./types";

const storageKey = "labelvault:workflow-demo:v1";
const amount = (value: bigint) => formatScaledUnits(value, 6) + " TEST";
const statusClass: Record<DemoTask["status"], string> = {
  Open: "status-open", "Awaiting review": "status-0", Accepted: "status-1", "Rejected by reviewers": "status-2",
  "Rejected by organization": "status-3", Settled: "status-4", Expired: "status-2",
};
function status(task: DemoTask, closed: boolean) {
  return <span className={`status ${statusClass[task.status]}`}><i />{task.status === "Open" && closed ? "Closed" : task.status}</span>;
}

function exportFile(campaign: DemoCampaign) {
  const url = URL.createObjectURL(new Blob([exportDataset(campaign) + "\n"], { type: "application/x-ndjson" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "labelvault-demo-" + campaign.id + ".jsonl";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function DemoWorkspace({ seat, create, selection, taskIndex, onNavigate }: {
  seat: WorkspaceSeat; create: boolean; selection: string | null; taskIndex: number | null;
  onNavigate: (seat: WorkspaceSeat, campaign?: string, index?: number, create?: boolean) => void;
}) {
  const [campaigns, setCampaigns] = useState<DemoCampaign[]>(initialCampaigns);
  const [ready, setReady] = useState(false);
  const [notice, setNotice] = useState<{ text: string; error?: boolean }>();
  const [reviewer, setReviewer] = useState(1);
  const [timeOffset, setTimeOffset] = useState(0);
  const [clock, setClock] = useState(() => Date.now());
  const [reset, setReset] = useState(false);
  const [working, setWorking] = useState(false);
  const role: DemoRole = seat === "My campaigns" ? "organization" : seat === "Review desk" ? "reviewer" : "trainer";
  const campaign = campaigns.find(item => item.id === selection);
  const task = campaign && taskIndex !== null ? campaign.tasks[taskIndex] : undefined;

  useEffect(() => {
    const initialize = window.setTimeout(() => {
      try {
        const saved = JSON.parse(localStorage.getItem(storageKey) ?? "null") as { campaigns: DemoCampaign[]; timeOffset: number } | null;
        if (saved && Array.isArray(saved.campaigns)) {
          setCampaigns(saved.campaigns);
          setTimeOffset(saved.timeOffset);
        }
      } catch { /* Start with the sample campaign when storage is unavailable. */ }
      setReady(true);
    }, 0);
    const timer = window.setInterval(() => setClock(Date.now()), 1000);
    return () => { clearTimeout(initialize); clearInterval(timer); };
  }, []);
  useEffect(() => {
    if (!ready) return;
    try { localStorage.setItem(storageKey, JSON.stringify({ campaigns, timeOffset })); }
    catch { /* The demo can continue for this page session when storage is full. */ }
  }, [campaigns, timeOffset, ready]);

  function update(next: DemoCampaign, message: string) {
    setCampaigns(previous => previous.map(item => item.id === next.id ? next : item));
    setNotice({ text: message });
  }
  function replaceTask(next: DemoTask, message: string) {
    if (!campaign || taskIndex === null) return;
    update({ ...campaign, tasks: campaign.tasks.map((item, index) => index === taskIndex ? next : item) }, message);
  }
  function attempt(fn: () => void) {
    try { fn(); } catch (error) { setNotice({ text: error instanceof Error ? error.message : "Action failed.", error: true }); }
  }
  function currentTime() { return clock + timeOffset; }
  function open(item: DemoCampaign, index?: number) {
    setNotice(undefined);
    onNavigate(seat, item.id, index);
  }
  function createCampaign(payload: CampaignInput) {
    attempt(() => {
      const item = makeCampaign(crypto.randomUUID(), payload);
      setCampaigns(previous => [...previous, item]);
      setNotice({ text: "Campaign funded in the simulation. Approve the demo trainer to begin labeling." });
      onNavigate("My campaigns", item.id, 0);
    });
  }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!campaign || taskIndex === null || working) return;
    const answer = String(new FormData(event.currentTarget).get("answer")).trim();
    setWorking(true);
    try {
      const fingerprint = await answerFingerprint(campaign.id, taskIndex, answer);
      replaceTask(submitAnswer(campaign, taskIndex, answer, fingerprint, currentTime()),
        "Label submitted. Switch to Review desk to collect independent votes.");
    } catch (error) { setNotice({ text: error instanceof Error ? error.message : "Could not submit the label.", error: true }); }
    finally { setWorking(false); }
  }
  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!task) return;
    const fields = new FormData(event.currentTarget);
    attempt(() => {
      const next = vote(task, reviewer, fields.get("verdict") === "approve", Number(fields.get("rating")),
        String(fields.get("note")), currentTime());
      replaceTask(next, next.status === "Accepted" ? "Two independent approvals. The owner now has a 72-hour approval window."
        : next.status === "Rejected by reviewers" ? "Two reviewers rejected the label. Its task budget is released."
        : "Review recorded. Switch to another reviewer to cast the next vote.");
    });
  }
  function advanceWindow() {
    if (!task?.deadline) return;
    const now = Date.now();
    setClock(now);
    setTimeOffset(previous => previous + Math.max(0, task.deadline! - (now + previous) + 1000));
    setNotice({ text: "Demo clock advanced past the 72-hour window." });
  }
  function resetDemo() {
    setCampaigns(initialCampaigns());
    setTimeOffset(0);
    setReviewer(1);
    setReset(false);
    setNotice({ text: "The sample workflow has been restored." });
    onNavigate("Campaigns");
  }

  const balance = campaign ? campaignBalance(campaign) : null;
  const deadlinePassed = !!task?.deadline && clock + timeOffset >= task.deadline;
  const myReview = task?.reviews.find(item => item.reviewer === reviewer);
  const canSeeAnswer = task?.answer && (role === "trainer" || role === "reviewer" || task.status === "Settled");
  const stages = ["Fund campaign", "Submit label", "Independent review", "Owner window", "Settle & export"];
  const stageIndex = !campaign ? 0 : !task || task.status === "Open" ? 1 : task.status === "Awaiting review" ? 2 :
    task.status === "Accepted" ? 3 : 4;

  return <>
    <div className="notice lv-demo-notice"><ShieldCheck size={18} />
      <span><strong>Interactive demo</strong> · Simulated TEST balances and role switching. All changes stay in this browser.</span>
      <button className="text-button" onClick={() => setReset(!reset)}><RotateCcw size={14} /> Reset demo</button>
    </div>
    {reset && <div className="notice"><span>Reset all local sample campaigns and labels?</span><button className="button outline" onClick={() => setReset(false)}>Cancel</button>
      <button className="button primary" onClick={resetDemo}>Reset sample data</button></div>}
    <div className="lv-demo-route" aria-label="Workflow progress">{stages.map((stage, index) =>
      <span key={stage} data-active={stageIndex === index} data-done={stageIndex > index}>
        <i>{stageIndex > index ? <Check size={13} /> : index + 1}</i>{stage}
      </span>)}</div>
    {notice && <div role={notice.error ? "alert" : "status"} className={`notice ${notice.error ? "error" : ""}`}>
      <span>{notice.text}</span><button onClick={() => setNotice(undefined)} aria-label="Dismiss message"><X size={16} /></button>
    </div>}
    {seat === "Administration" ? <section className="panel stack">
      <h1>Protocol configuration</h1><p className="muted">The simulation mirrors the program&apos;s funding and review rules.</p>
      <div className="metrics"><div><span>Trainer share</span><strong>40%</strong></div><div><span>Reviewer reserve</span><strong>30%</strong></div>
        <div><span>Treasury</span><strong>15%</strong></div><div><span>Buyback</span><strong>15%</strong></div></div>
      <p>Two matching votes determine the review verdict. A split vote requires reviewer 3. The organization has 72 hours to veto an accepted answer.</p>
      <button className="button primary" onClick={() => onNavigate("Campaigns")}>Explore demo campaigns <ArrowRight size={16} /></button>
    </section> : create ? <section className="panel stack">
      <button className="text-button" onClick={() => onNavigate("My campaigns")}><ArrowLeft size={16} /> My campaigns</button>
      <h1>Create a campaign</h1><CampaignForm onSubmit={createCampaign} />
    </section> : !campaign ? <section className="panel stack">
      <div className="line"><div><h1>{seat === "Campaigns" ? "Find work" : seat}</h1><p className="muted">Select a sample campaign or create your own dataset.</p></div>
        <button className="button primary" onClick={() => onNavigate("My campaigns", undefined, undefined, true)}>New campaign <ArrowRight size={16} /></button></div>
      <div className="campaign-list">{campaigns.map(item => <button key={item.id} className="campaign-tile" onClick={() => open(item, 0)}>
        <span className="tile-icon"><Layers3 size={20} /></span><span><strong>{item.title}</strong>
          <small>{item.tasks.length} tasks · {amount(campaignBalance(item).escrow)} simulated escrow</small></span><ChevronRight size={18} />
      </button>)}</div>
    </section> : balance && <>
      <section className="panel stack">
        <button className="text-button" onClick={() => onNavigate(seat)}><ArrowLeft size={16} /> All campaigns</button>
        <div className="line"><div><p className="eyebrow">DEMO CAMPAIGN</p><h1>{campaign.title}</h1></div>
          <span className={`status ${campaign.closed ? "" : "status-open"}`}><i />{campaign.closed ? "Closed" : "Funded"}</span></div>
        <div className="metrics">
          <div><span>Escrow balance</span><strong>{amount(balance.escrow)}</strong></div><div><span>Trainer reward</span><strong>{amount(balance.trainerReward)}</strong></div>
          <div><span>Released funds</span><strong>{amount(balance.released)}</strong></div>
          <div><span>Settled labels</span><strong>{campaign.tasks.filter(item => item.status === "Settled").length} / {campaign.tasks.length}</strong></div>
        </div>
        <div className="lv-demo-roles" role="group" aria-label="Simulate workflow role">
          <span>Act as</span>{(["My campaigns", "Campaigns", "Review desk"] as const).map(value =>
            <button className={`button ${seat === value ? "primary" : "outline"}`} key={value} aria-pressed={seat === value}
              onClick={() => { setNotice(undefined); onNavigate(value, campaign.id, taskIndex ?? 0); }}>
              {value === "My campaigns" ? "Organization" : value === "Campaigns" ? "Trainer" : "Reviewer"}</button>)}
          {role === "reviewer" && <div className="lv-demo-reviewer" role="group" aria-label="Independent reviewer">
            {[1, 2, 3].map(n => <button key={n} className={`button ${reviewer === n ? "primary" : "outline"}`}
              aria-pressed={reviewer === n} onClick={() => setReviewer(n)}>R{n}</button>)}
          </div>}
        </div>
        {role === "organization" && <div className="actions">
          {!campaign.trainerApproved && !campaign.closed && <button className="button primary" onClick={() => update({ ...campaign, trainerApproved: true }, "Demo trainer approved.")}>Approve demo trainer</button>}
          <button className="button outline" disabled={!balance.released} onClick={() => update({ ...campaign, withdrawn: (BigInt(campaign.withdrawn) + balance.released).toString() }, "Released TEST withdrawn in the simulation.")}>Withdraw released funds</button>
          <button className="button outline" disabled={!exportDataset(campaign)} onClick={() => exportFile(campaign)}><Download size={15} /> Export settled JSONL</button>
          {!campaign.closed && <button className="button quiet" onClick={() => update({ ...campaign, closed: true }, "Campaign closed. Unsubmitted task budgets are now releasable.")}>Close campaign</button>}
        </div>}
      </section>
      <div className="workspace">
        <section className="panel tasks"><div className="line"><h2>Tasks</h2><span className="muted">{campaign.tasks.length}</span></div>
          {campaign.tasks.map((item, index) => <button key={index} className={`task-row ${taskIndex === index ? "selected" : ""}`}
            aria-current={taskIndex === index ? "true" : undefined} onClick={() => open(campaign, index)}><FileText size={17} /><span>
              <strong>Task {index + 1}</strong><small>{item.prompt}</small>{status(item, campaign.closed)}</span><ChevronRight size={16} /></button>)}
        </section>
        <section className="panel stack task-panel" key={`${campaign.id}/${taskIndex}/${reviewer}/${role}`}>
          {!task ? <div className="empty"><FileText size={26} /><h2>Select a task</h2></div> : <>
            <div className="line"><h2>Task {(taskIndex ?? 0) + 1}</h2>{status(task, campaign.closed)}</div>
            <div className="prompt"><span>DATASET PROMPT</span><p>{task.prompt}</p></div>
            {task.status === "Open" && (role === "trainer" && campaign.trainerApproved && !campaign.closed ?
              <form className="form stack" onSubmit={event => void submit(event)}>
                <label>Your answer<textarea name="answer" required rows={5} maxLength={8000} placeholder="Positive — the customer praises the delivery and the replacement." /></label>
                <button className="button primary" disabled={working}>Submit answer <ArrowRight size={16} /></button>
              </form> : <p className="notice">{campaign.closed ? "This campaign is closed." : campaign.trainerApproved ?
                "Switch to the Trainer role to submit a label." : "Switch to Organization and approve the demo trainer first."}</p>)}
            {task.fingerprint && <div className="task-proof"><Fingerprint size={17} /><span className="fingerprint" title={task.fingerprint}>{task.fingerprint}</span></div>}
            {canSeeAnswer ? <div className="answer"><h3>Answer</h3><p>{task.answer}</p></div> : task.answer && task.status === "Accepted" && role === "organization" ?
              <div className="answer"><h3>Answer preview</h3><p>{task.answer!.slice(0, Math.max(1, Math.min(180, Math.floor(task.answer!.length / 3))))}…</p><p className="muted">Full answer is revealed after settlement.</p></div> : null}
            {task.status === "Awaiting review" && <>
              <div className="notice"><ClipboardCheck size={17} /><span>{task.reviews.filter(item => item.approve).length} approvals · {task.reviews.filter(item => !item.approve).length} rejections. Two matching votes required.</span></div>
              {!deadlinePassed && role === "reviewer" && !myReview && <form className="form stack" onSubmit={review}>
                <fieldset className="lv-choices"><legend>Reviewer {reviewer} verdict</legend><label><input required type="radio" name="verdict" value="approve" />Approve</label>
                  <label><input required type="radio" name="verdict" value="reject" />Reject</label></fieldset>
                <fieldset className="lv-choices"><legend>Rating out of 5</legend>{[1, 2, 3, 4, 5].map(n => <label key={n}><input required type="radio" name="rating" value={n} />{n}</label>)}</fieldset>
                <label>Review note<textarea required maxLength={8000} rows={3} name="note" /></label>
                <button className="button primary">Submit review <ShieldCheck size={16} /></button>
              </form>}
              {myReview && role === "reviewer" && <p className="muted">Reviewer {reviewer} already voted. Select a different independent reviewer.</p>}
              {role !== "reviewer" && <p className="muted">Switch to Reviewer to evaluate this label.</p>}
              {!deadlinePassed && <button className="text-button" onClick={advanceWindow}><Clock3 size={14} /> Simulate review deadline</button>}
              {deadlinePassed && <button className="button outline" onClick={() => replaceTask({ ...task, status: "Expired" }, "Review deadline expired. Task funds released.")}>Expire submission</button>}
            </>}
            {task.status === "Accepted" && <>
              <div className="deadline"><Clock3 size={18} /><div><strong>{deadlinePassed ? "Approval window ended" : "72-hour owner approval window"}</strong>
                <span>{deadlinePassed ? "Settlement is available." : "Review accepted. The owner may veto before the deadline."}</span></div></div>
              {!deadlinePassed && role === "organization" && <form className="form stack" onSubmit={event => {
                event.preventDefault(); const reason = String(new FormData(event.currentTarget).get("reason")).trim();
                replaceTask({ ...task, status: "Rejected by organization", reason }, "Owner vetoed the answer. Task budget released.");
              }}><label>Rejection reason<textarea required name="reason" rows={3} maxLength={8000} /></label><button className="button outline">Reject submission</button></form>}
              {!deadlinePassed ? <button className="button primary" onClick={advanceWindow}>Simulate 72 hours passing <Clock3 size={15} /></button>
                : <button className="button primary" onClick={() => replaceTask({ ...task, status: "Settled" }, "Settled in the demo. Trainer, treasury and buyback shares paid; reviewers can claim fees.")}>Settle submission <Check size={16} /></button>}
            </>}
            {task.status === "Settled" && <>
              <div className="answer"><h3>Simulated payout</h3><dl className="lv-breakdown">
                <div><dt>Trainer reward</dt><dd>{amount(balance.trainerReward)}</dd></div>
                <div><dt>Each approving reviewer</dt><dd>{amount(balance.reviewFee)}</dd></div>
                <div><dt>Treasury</dt><dd>{amount(balance.treasuryShare)}</dd></div>
                <div><dt>Buyback</dt><dd>{amount(balance.buybackShare)}</dd></div>
              </dl></div>
              {role === "reviewer" && myReview?.approve && (myReview.claimed ? <p className="notice">Reviewer {reviewer} fee claimed.</p>
                : <button className="button primary" onClick={() => replaceTask({ ...task, reviews: task.reviews.map(item => item.reviewer === reviewer ? { ...item, claimed: true } : item) }, "Reviewer fee claimed in the demo.")}>Claim {amount(balance.reviewFee)}</button>)}
              {role === "organization" && <button className="button outline" onClick={() => exportFile(campaign)}><Download size={15} /> Download settled labels</button>}
            </>}
            {task.reviews.length > 0 && task.status !== "Awaiting review" && <div className="answer"><h3>Review notes</h3>
              {task.reviews.map(item => <div key={item.reviewer} className="note"><strong>Reviewer {item.reviewer} · {item.approve ? "Approved" : "Rejected"} · {item.rating}/5</strong>
                <p>{item.note}</p>{item.claimed && <span className="muted">Fee claimed</span>}</div>)}</div>}
            {task.reason && <div className="answer"><h3>Owner rejection reason</h3><p>{task.reason}</p></div>}
          </>}
        </section>
      </div>
      <div className="notice"><LockKeyhole size={16} /><span>All simulated balances are calculated from the same fee allocation used by the Solana program.</span></div>
    </>}
  </>;
}
