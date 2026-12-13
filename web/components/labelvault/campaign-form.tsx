import { useState, type FormEvent } from "react";
import { ArrowLeft, ArrowRight, Check, Database, FileUp, LockKeyhole } from "lucide-react";
import { ApiError, errorMessage, formatScaledUnits, formatUnits, shortAddress, vaultRequest, type FundingQuote } from "./types";
import type { DatasetIssue } from "@/shared/dataset";

const stepNames = ["Import dataset", "Review budget", "Fund campaign"];

export function CampaignForm({ mint, ready, busy, funding, onSubmit }: {
  mint: string | null; ready: boolean; busy: boolean; funding: boolean; onSubmit: (payload: Record<string, unknown>) => void;
}) {
  const [file, setFile] = useState<File | null>(null);
  const [preview, setPreview] = useState<{ payload: Record<string, unknown>; quote: FundingQuote } | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [importError, setImportError] = useState<{ message: string; issues?: DatasetIssue[] } | null>(null);
  const [step, setStep] = useState(0);

  async function quote(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const random = crypto.getRandomValues(new Uint32Array(2));
    const campaignId = ((BigInt(random[0]) << 32n) + BigInt(random[1])).toString();
    const payload = { kind: "campaign", campaignId, title: String(fields.get("title")),
      mint: String(fields.get("mint")), reward: String(fields.get("reward")) };
    setQuoting(true);
    setImportError(null);
    try {
      const extension = file?.name.split(".").pop()?.toLowerCase();
      if (file && extension !== "csv" && extension !== "jsonl") throw new Error("Choose a CSV or JSONL file.");
      if (file && file.size > 450_000) throw new Error("Choose a file smaller than 450 KB.");
      const input = file
        ? { ...payload, dataset: { format: extension, text: await file.text() } }
        : { ...payload, prompts: String(fields.get("prompts")).split("\n").map(line => line.trim()).filter(Boolean) };
      const result = await vaultRequest<FundingQuote>({ op: "previewCampaign", payload: input });
      setPreview({ payload: input, quote: result });
      setStep(1);
    } catch (error) {
      setImportError({ message: errorMessage(error), issues: error instanceof ApiError ? error.issues : undefined });
    } finally {
      setQuoting(false);
    }
  }

  const position = funding ? 2 : step;
  const amount = (value: string) => preview?.quote.decimals === undefined ? formatUnits(value) : formatScaledUnits(value, preview.quote.decimals);

  return <div className="lv-wizard">
    <ol className="lv-steps" aria-label="Campaign setup">
      {stepNames.map((name, index) => <li key={name} aria-current={position === index ? "step" : undefined}>
        <span>{index < position ? <Check size={15} /> : index + 1}</span>{name}
      </li>)}
    </ol>
    <div className="lv-wizard-grid">
      <div className="stack">
        {!ready && <p className="notice" role="status">Campaign funding opens after the protocol administrator initializes devnet.</p>}
        <form hidden={step !== 0} onSubmit={event => void quote(event)} onChange={() => setImportError(null)} className="form stack lv-import">
          <label>Campaign name<input name="title" required maxLength={90} placeholder="Product review sentiment" /></label>
          <div className="inline">
            <label>SPL token mint<input name="mint" required defaultValue={mint ?? ""} placeholder="Mint address" /></label>
            <label>Trainer reward <span className="muted">Base units per task</span><input name="reward" required inputMode="numeric" pattern="[0-9]{1,20}" defaultValue="1000000" /></label>
          </div>
          <label className="lv-upload">
            <FileUp size={22} /><strong>{file ? file.name : "Choose a dataset"}</strong><span>CSV or JSONL · up to 200 prompts</span>
            <input type="file" accept=".csv,.jsonl" onChange={event => setFile(event.target.files?.[0] ?? null)} />
          </label>
          {!file && <label>Or enter prompts <span className="muted">One per line</span><textarea name="prompts" required rows={4} placeholder="Classify the sentiment in this product review…" /></label>}
          {importError && <div className="notice error" role="alert"><div><p>{importError.message}</p>
            {!!importError.issues?.length && <ul>{importError.issues.map(issue => <li key={`${issue.line}-${issue.message}`}>Line {issue.line} · {issue.message}</li>)}</ul>}
          </div></div>}
          <button className="button primary" disabled={!ready || busy || quoting}>{quoting ? "Validating dataset…" : "Review budget"} <ArrowRight size={16} /></button>
        </form>
        {step === 1 && preview && <section className="stack" aria-label="Budget review" aria-live="polite">
          <h2>Review deposit</h2>
          <div className="lv-quote"><LockKeyhole size={20} /><div><span>Escrow deposit · {preview.quote.taskCount} tasks</span><strong>{amount(preview.quote.totalDeposit)} <small>{preview.quote.decimals === undefined ? "base units" : "tokens"}</small></strong>
            <span>{formatUnits(preview.quote.totalDeposit)} base units · Mint {shortAddress(String(preview.payload.mint))}</span></div></div>
          <dl className="lv-breakdown">
            <div><dt>Deposit per task</dt><dd>{amount(preview.quote.pricePerTask)}</dd></div>
            <div><dt>Trainer reward per task</dt><dd>{amount(String(preview.payload.reward))}</dd></div>
            <div><dt>Fee per matching reviewer</dt><dd>{amount(preview.quote.reviewFee)}</dd></div>
            <div><dt>Treasury per task</dt><dd>{amount(preview.quote.treasuryShare)}</dd></div>
            <div><dt>Buyback per task</dt><dd>{amount(preview.quote.buybackShare)}</dd></div>
          </dl>
          <div className="actions"><button className="button outline" disabled={busy} onClick={() => setStep(0)}><ArrowLeft size={16} /> Edit dataset</button>
            <button className="button primary" disabled={busy} onClick={() => onSubmit(preview.payload)}>Fund campaign <ArrowRight size={16} /></button></div>
        </section>}
      </div>
      <aside className="lv-wizard-aside"><Database size={22} /><h2>Dataset format</h2>
        <p>Import one task per row. Use a <code>prompt</code> column in CSV or a <code>prompt</code> field in each JSONL record.</p>
        <a className="text-button" download="labelvault-example.csv" href={`data:text/csv,${encodeURIComponent('prompt\n"Classify the sentiment: The delivery was fast."\n"Classify the sentiment: The box arrived damaged."\n')}`}>Download sample CSV <ArrowRight size={15} /></a>
      </aside>
    </div>
  </div>;
}
