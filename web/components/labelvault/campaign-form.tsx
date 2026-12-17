import { useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, Check, Database, FileUp, LockKeyhole } from "lucide-react";
import { DatasetError, parseDataset, type DatasetIssue } from "@/shared/dataset";
import { quoteCampaign, type CampaignInput } from "./demo-model";
import { formatScaledUnits } from "./types";

const steps = ["Import dataset", "Review budget", "Fund demo campaign"];
const amount = (value: bigint) => formatScaledUnits(value, 6);

export function CampaignForm({ onSubmit }: { onSubmit: (payload: CampaignInput) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<{ payload: CampaignInput; quote: ReturnType<typeof quoteCampaign> } | null>(null);
  const [error, setError] = useState<{ message: string; issues?: DatasetIssue[] } | null>(null);
  const [step, setStep] = useState(0);
  const [quoting, setQuoting] = useState(false);

  async function quote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    setQuoting(true);
    setError(null);
    try {
      const extension = file?.name.split(".").pop()?.toLowerCase();
      if (file && extension !== "csv" && extension !== "jsonl") throw new Error("Choose a CSV or JSONL file.");
      if (file && file.size > 450_000) throw new Error("Choose a file smaller than 450 KB.");
      const prompts = file && (extension === "csv" || extension === "jsonl")
        ? parseDataset({ format: extension, text: await file.text() })
        : String(fields.get("prompts")).split("\n").map(line => line.trim()).filter(Boolean);
      const payload = { title: String(fields.get("title")), reward: String(fields.get("reward")), prompts };
      setPreview({ payload, quote: quoteCampaign(payload) });
      setStep(1);
    } catch (cause) {
      setError({ message: cause instanceof Error ? cause.message : "Could not import dataset.",
        issues: cause instanceof DatasetError ? cause.issues : undefined });
    } finally { setQuoting(false); }
  }

  return <div className="lv-wizard">
    <ol className="lv-steps" aria-label="Campaign setup">{steps.map((name, index) =>
      <li key={name} aria-current={step === index ? "step" : undefined}>
        <span>{index < step ? <Check size={15} /> : index + 1}</span>{name}
      </li>)}</ol>
    <div className="lv-wizard-grid">
      <div className="stack">
        <form hidden={step !== 0} onSubmit={event => void quote(event)} onChange={() => setError(null)} className="form stack lv-import">
          <label>Campaign name<input name="title" required maxLength={90} placeholder="Product review sentiment" /></label>
          <label>Trainer reward <span className="muted">TEST base units per task (1,000,000 = 1 TEST)</span>
            <input name="reward" required inputMode="numeric" pattern="[0-9]{1,20}" defaultValue="1000000" />
          </label>
          <label className="lv-upload"><FileUp size={22} /><strong>{file ? file.name : "Choose a dataset"}</strong>
            <span>CSV or JSONL · up to 200 prompts</span>
            <input type="file" accept=".csv,.jsonl" onChange={event => setFile(event.target.files?.[0] ?? null)} />
          </label>
          {!file && <label>Or enter prompts <span className="muted">One per line</span>
            <textarea name="prompts" required rows={5} placeholder="Classify the sentiment in this product review…" /></label>}
          {error && <div className="notice error" role="alert"><div><p>{error.message}</p>
            {!!error.issues?.length && <ul>{error.issues.map(issue => <li key={`${issue.line}-${issue.message}`}>Line {issue.line} · {issue.message}</li>)}</ul>}
          </div></div>}
          <button className="button primary" disabled={quoting}>{quoting ? "Validating dataset…" : "Review budget"} <ArrowRight size={16} /></button>
        </form>
        {step === 1 && preview && <section className="stack" aria-label="Budget review">
          <h2>Review deposit</h2>
          <div className="lv-quote"><LockKeyhole size={20} /><div><span>Simulated escrow · {preview.quote.taskCount} tasks</span>
            <strong>{amount(preview.quote.totalDeposit)} <small>TEST</small></strong></div></div>
          <dl className="lv-breakdown">
            <div><dt>Deposit per task</dt><dd>{amount(preview.quote.pricePerTask)}</dd></div>
            <div><dt>Trainer reward per task</dt><dd>{amount(preview.quote.trainerReward)}</dd></div>
            <div><dt>Fee per approving reviewer</dt><dd>{amount(preview.quote.reviewFee)}</dd></div>
            <div><dt>Treasury per task</dt><dd>{amount(preview.quote.treasuryShare)}</dd></div>
            <div><dt>Buyback per task</dt><dd>{amount(preview.quote.buybackShare)}</dd></div>
          </dl>
          <div className="actions"><button className="button outline" onClick={() => setStep(0)}><ArrowLeft size={16} /> Edit dataset</button>
            <button className="button primary" onClick={() => onSubmit(preview.payload)}>Fund demo campaign <ArrowRight size={16} /></button></div>
        </section>}
      </div>
      <aside className="lv-wizard-aside"><Database size={22} /><h2>Dataset format</h2>
        <p>Import one task per row. Use a <code>prompt</code> column in CSV or a <code>prompt</code> field in each JSONL record. Data stays in this browser.</p>
        <a className="text-button" download="labelvault-example.csv" href={`data:text/csv,${encodeURIComponent('prompt\n"Classify the sentiment: The delivery was fast."\n"Classify the sentiment: The box arrived damaged."\n')}`}>Download sample CSV <ArrowRight size={15} /></a>
      </aside>
    </div>
  </div>;
}
