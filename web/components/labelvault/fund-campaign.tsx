import { useEffect, useState, type FormEvent } from "react";
import { type Address } from "@solana/kit";
import { FileUp, RefreshCw, Wallet } from "lucide-react";
import { type Rpc } from "@/shared/chain";
import { parseDataset, DatasetError, MAX_TASKS } from "@/shared/dataset";
import { fundingAssets, fundingQuote, units, type Asset } from "@/shared/wallet-funding";
import { type Request } from "@/shared/wallet-roles";
import { shortAddress } from "./types";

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
  const [assets, setAssets] = useState<Asset[]>();
  const [selection, setSelection] = useState("");
  const [error, setError] = useState("");
  const [revision, refresh] = useState(0);
  const [fileError, setFileError] = useState("");
  const [prompts, setPrompts] = useState<string[]>([]);
  const [file, setFile] = useState("");
  const asset = assets?.find((item) => item.source === selection);
  useEffect(() => {
    let stale = false;
    fundingAssets(rpc, actor)
      .then((result) => {
        if (!stale) setAssets(result);
      })
      .catch(() => {
        if (!stale) setError("Devnet could not load your token accounts. Refresh balances to try again.");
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
  if (asset && reward && prompts.length) {
    try {
      quote = fundingQuote(reward, asset.decimals, prompts.length);
      if (quote.totalDeposit > asset.balance)
        issue = "Insufficient tokens for this deposit. Reduce the reward or choose a different account.";
    } catch (e) {
      issue = e instanceof Error ? e.message : "Check the reward.";
    }
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (fundingReady && asset && quote && !issue && name.trim())
      onReview({ kind: "fund", asset, name: name.trim(), reward, prompts });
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
        <h3>Funding account</h3>
        <button
          type="button"
          className="text-button"
          onClick={() => {
            setAssets(undefined);
            setSelection("");
            setError("");
            refresh((v) => v + 1);
          }}
        >
          <RefreshCw size={14} /> Refresh balances
        </button>
      </div>
      {error ? (
        <p role="alert" className="notice error">
          {error}
        </p>
      ) : !assets ? (
        <p role="status">Checking Devnet balances…</p>
      ) : !assets.length ? (
        <p className="notice">
          No eligible token balance. Use a funded classic SPL token account with no mint freeze authority.
          Devnet SOL pays transaction fees separately.
        </p>
      ) : (
        <div className="wv-pair">
          <label>
            Mint and available balance
            <select required value={selection} onChange={(e) => setSelection(e.target.value)}>
              <option value="">Choose an existing token</option>
              {assets.map((a) => (
                <option key={a.source} value={a.source}>
                  {shortAddress(a.mint, 7, 6)} · {units(a.balance, a.decimals)} available ·{" "}
                  {shortAddress(a.source, 4, 4)}
                </option>
              ))}
            </select>
          </label>
          <label>
            Labeller reward per task
            <input
              required
              inputMode="decimal"
              maxLength={80}
              placeholder="Enter token amount"
              value={reward}
              onChange={(e) => setReward(e.target.value.trim())}
            />
          </label>
        </div>
      )}
      {asset && <p className="muted">Verify the mint before signing · {asset.mint}</p>}
      {asset && quote && (
        <div className="metrics" aria-live="polite">
          <div>
            <span>Escrow deposit</span>
            <strong>{units(quote.totalDeposit, asset.decimals)}</strong>
          </div>
          <div>
            <span>Cost per task</span>
            <strong>{units(quote.pricePerTask, asset.decimals)}</strong>
          </div>
          <div>
            <span>Each approving reviewer</span>
            <strong>{units(quote.reviewFee, asset.decimals)}</strong>
          </div>
          <div>
            <span>Remaining balance</span>
            <strong>{issue ? "—" : units(asset.balance - quote.totalDeposit, asset.decimals)}</strong>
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
          <>Review the escrow and network fee first. Choose <strong>Fund campaign in Phantom</strong> to
            sign. The campaign starts after confirmation.</>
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
