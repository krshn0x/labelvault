import { useEffect, useState, type FormEvent } from "react";
import { type Address } from "@solana/kit";
import { FileUp, RefreshCw, Wallet } from "lucide-react";
import { type Rpc } from "@/shared/chain";
import { parseDataset, DatasetError, MAX_TASKS } from "@/shared/dataset";
import { fundingBalance, fundingQuote, sol } from "@/shared/wallet-funding";
import { type Request } from "@/shared/wallet-roles";

export function FundCampaign({
  rpc,
  actor,
  onReview,
  fundingReady,
}: {
  rpc: Rpc;
  fundingReady: boolean;
  actor: Address;
  onReview: (r: Request) => void;
}) {
  const [name, setName] = useState("");
  const [reward, setReward] = useState("");
  const [funds, setFunds] = useState<Awaited<ReturnType<typeof fundingBalance>>>();
  const [error, setError] = useState("");
  const [revision, refresh] = useState(0);
  const [fileError, setFileError] = useState("");
  const [prompts, setPrompts] = useState<string[]>([]);
  const [file, setFile] = useState("");
  useEffect(() => {
    let stale = false;
    fundingBalance(rpc, actor)
      .then((result) => {
        if (!stale) setFunds(result);
      })
      .catch(() => {
        if (!stale) setError("Devnet could not load your SOL balance. Refresh balance to try again.");
      });
    return () => {
      stale = true;
    };
  }, [actor, rpc, revision]);
  async function upload(f: File) {
    setFileError("");
    setPrompts([]);
    setFile(f.name);
    try {
      if (!/\.(csv|jsonl)$/i.test(f.name) || f.size > 2_000_000)
        throw Error("Choose a CSV or JSONL file under 2 MB.");
      const items = parseDataset({
        format: f.name.toLowerCase().endsWith(".csv") ? "csv" : "jsonl",
        text: await f.text(),
      });
      setPrompts(items);
    } catch (e) {
      setFileError(
        e instanceof DatasetError
          ? e.issues
              .slice(0, 3)
              .map((i) => "Line " + i.line + " · " + i.message)
              .join(" / ")
          : e instanceof Error
            ? e.message
            : "Unable to read the dataset.",
      );
    }
  }
  let quote: ReturnType<typeof fundingQuote> | undefined;
  let issue = "";
  if (funds && reward && prompts.length) {
    try {
      quote = fundingQuote(reward, 9, prompts.length);
      if (quote.totalDeposit + funds.rent + funds.temporaryRent >= funds.balance)
        issue = "Insufficient Devnet SOL for the deposit, rent and fee. Reduce the reward or add test SOL.";
    } catch (e) {
      issue = e instanceof Error ? e.message : "Check the reward.";
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (fundingReady && funds && quote && !issue && name.trim())
      onReview({ kind: "fund", name: name.trim(), reward, prompts });
  }
  return (
    <form className="panel stack form" onSubmit={submit}>
      <div>
        <p className="eyebrow">ORGANIZATION · SOLANA DEVNET</p>
        <h2>Create campaign</h2>
      </div>
      <label>
        Campaign name
        <input
          required
          maxLength={90}
          value={name}
          placeholder="Customer support routing"
          onChange={(e) => setName(e.target.value)}
        />
      </label>
      <label className="lv-upload">
        <FileUp size={20} /> {file || "Upload a dataset"}
        <span className="muted">CSV or JSONL · one prompt field per task · up to {MAX_TASKS} tasks</span>
        <input
          type="file"
          accept=".csv,.jsonl"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void upload(f);
          }}
        />
      </label>
      {fileError && (
        <p className="notice error" role="alert">
          {fileError}
        </p>
      )}
      {prompts.length > 0 && (
        <details>
          <summary>{prompts.length} tasks imported · Preview prompts</summary>
          <ol className="wv-prompts">
            {prompts.map((p, i) => (
              <li key={i}>{p}</li>
            ))}
          </ol>
        </details>
      )}
      <div className="line">
        <h3>Devnet SOL</h3>
        <button
          type="button"
          className="text-button"
          onClick={() => {
            setFunds(undefined);
            setError("");
            refresh((v) => v + 1);
          }}
        >
          <RefreshCw size={14} /> Refresh balance
        </button>
      </div>
      {error ? (
        <p role="alert" className="notice error">
          {error}
        </p>
      ) : !funds ? (
        <p role="status">Checking Devnet SOL balance…</p>
      ) : (
        <div className="line">
          <span>Wallet balance</span>
          <strong>{sol(funds.balance)}</strong>
        </div>
      )}
      {funds?.balance === 0n && (
        <p className="notice">Add test SOL to this wallet on Solana Devnet to fund a campaign.</p>
      )}
      <label>
        Labeller reward per task (SOL)
        <input
          required
          inputMode="decimal"
          maxLength={30}
          placeholder="0.002"
          value={reward}
          onChange={(e) => setReward(e.target.value.trim())}
        />
      </label>
      {funds && quote && (
        <div className="metrics" aria-live="polite">
          <div>
            <span>Escrow deposit</span>
            <strong>{sol(quote.totalDeposit)}</strong>
          </div>
          <div>
            <span>Cost per task</span>
            <strong>{sol(quote.pricePerTask)}</strong>
          </div>
          <div>
            <span>Each approving reviewer</span>
            <strong>{sol(quote.reviewFee)}</strong>
          </div>
          <div>
            <span>Campaign and escrow rent</span>
            <strong>{sol(funds.rent)}</strong>
          </div>
        </div>
      )}
      {issue && (
        <p className="notice error" role="alert">
          {issue}
        </p>
      )}
      <p className="muted">
        {fundingReady ? (
          <>
            Test SOL is wrapped automatically for escrow. Review the deposit, rent and network fee before
            signing. Choose <strong>Fund campaign in Phantom</strong> to sign. The campaign starts after
            confirmation.
          </>
        ) : (
          "Funding requires an active Devnet configuration and a wallet with Devnet signing enabled. Keep this page open to retain your draft."
        )}
      </p>
      <button className="button primary" disabled={!fundingReady || !quote || !!issue || !name.trim()}>
        <Wallet size={16} /> Review funding
      </button>
    </form>
  );
}
