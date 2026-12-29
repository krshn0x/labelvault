import { address, type Address } from "@solana/kit";
import { APPROVAL_WINDOW, chain, hashText, hex, submissionPda, type Rpc } from "../shared/chain";
import { discover, summary } from "../shared/discovery";
import { SubmissionStatus as Status } from "../shared/generated";
import type { Action, Remote } from "../shared/workspace";
import { WorkspaceError } from "./auth";
import type { Query } from "./database";

function deny(): never {
  throw new WorkspaceError("This wallet does not have access to this campaign.");
}
type Ledger = ReturnType<typeof chain>;
type Campaign = NonNullable<Awaited<ReturnType<Ledger["campaign"]>>>;
type Stored = { owner: string; name: string; prompts: string[]; task: number | null };

export function workspace(
  sql: Query,
  rpc: Rpc,
  actor: Address,
  ledger = chain(rpc, "confirmed"),
  scan = discover,
) {
  async function submissions(key: Address, c: Campaign) {
    const keys = await Promise.all(Array.from({ length: c.taskCount }, (_, i) => submissionPda(key, i)));
    return ledger.submissions(keys, key);
  }
  async function eligible(key: Address, c: Campaign, wallet: Address) {
    return (
      wallet !== c.owner &&
      (await ledger.reviewer(wallet)) &&
      !(await ledger.trainerAccess(key, wallet)) &&
      !(await submissions(key, c)).some((s) => s?.trainer === wallet)
    );
  }
  async function list() {
    const rows = await scan(rpc, actor);
    const invites = await sql<{ campaign: string }>(
      "select campaign from labelvault.reviewers where wallet=$1",
      [actor],
    );
    for (const invite of invites) {
      const key = address(invite.campaign);
      if (rows.some((r) => r.campaign === key)) continue;
      const c = await ledger.campaign(key);
      if (c && (await eligible(key, c, actor))) rows.push(summary(key, "reviewer", c));
    }
    const details = await sql<{ address: string; name: string; task: number | null }>(
      `select c.address,c.name,p.task from labelvault.campaigns c
    left join labelvault.progress p on p.campaign=c.address and p.wallet=$1
    where c.address in (select jsonb_array_elements_text($2::text::jsonb))
    order by p.updated_at desc nulls last,c.created_at desc`,
      [actor, JSON.stringify(rows.map((r) => r.campaign))],
    );
    return {
      rows: [
        ...details.map((d) => ({
          ...rows.find((r) => r.campaign === d.address)!,
          name: d.name,
          index: d.task ?? 0,
        })),
        ...rows.filter((r) => !details.some((d) => d.address === r.campaign)),
      ],
    };
  }
  return async function handle(input: Action) {
    if (input.action === "list") return list();
    const key = address(input.campaign);
    const c = await ledger.campaign(key);
    if (!c || c.approvalWindowSecs !== APPROVAL_WINDOW) deny();
    const owner = c.owner === actor;
    if (input.action === "publish") {
      if (!owner || input.prompts.length !== c.taskCount) deny();
      const values = [key, actor, input.name, JSON.stringify(input.prompts)];
      await sql(
        "insert into labelvault.campaigns(address,owner,name,prompts) values($1,$2,$3,$4::text::jsonb) on conflict(address) do nothing",
        values,
      );
      const same = await sql(
        "select 1 from labelvault.campaigns where address=$1 and owner=$2 and name=$3 and prompts=$4::text::jsonb",
        values,
      );
      if (!same.length)
        throw new WorkspaceError("This campaign already has a different dataset. Open its synced copy.", 409);
      return { ok: true };
    }
    const [stored] = await sql<Stored>(
      `select c.name,c.owner,c.prompts,p.task from labelvault.campaigns c left join labelvault.progress p
     on p.campaign=c.address and p.wallet=$2 where c.address=$1`,
      [key, actor],
    );
    if (!stored || stored.owner !== c.owner || stored.prompts.length !== c.taskCount) deny();
    if (input.action === "share") {
      if (!owner) deny();
      const target = address(input.target);
      if (input.revoke)
        await sql("delete from labelvault.reviewers where campaign=$1 and wallet=$2", [key, target]);
      else {
        if (!(await eligible(key, c, target)))
          throw new WorkspaceError("Choose an approved reviewer who has not labelled this campaign.");
        await sql("insert into labelvault.reviewers(campaign,wallet) values($1,$2) on conflict do nothing", [
          key,
          target,
        ]);
      }
      return { ok: true };
    }
    const trainer = !owner && (await ledger.trainerAccess(key, actor));
    const reviewer =
      !owner &&
      !trainer &&
      (await sql("select 1 from labelvault.reviewers where campaign=$1 and wallet=$2", [key, actor])).length >
        0 &&
      (await eligible(key, c, actor));
    if (!owner && !trainer && !reviewer) deny();
    const index = input.index ?? stored.task ?? 0;
    if (index >= c.taskCount) deny();
    if (input.action === "entry") {
      const pda = await submissionPda(key, index);
      const [sub] = await ledger.submissions([pda], key);
      if (!sub) deny();
      const expected =
        input.kind === "answer" && trainer && sub.trainer === actor
          ? sub.answerHash
          : input.kind === "review" && reviewer
            ? (await ledger.review(pda, actor))?.noteHash
            : input.kind === "veto" && owner && sub.status === Status.RejectedByOrganization
              ? sub.reasonHash
              : undefined;
      const fingerprint = await hashText(input.text);
      if (!expected || hex(expected) !== fingerprint)
        throw new WorkspaceError("Text does not match this wallet’s confirmed Devnet record.", 409);
      await sql(
        `insert into labelvault.entries(campaign,task,kind,author,body,fingerprint) values($1,$2,$3,$4,$5,$6)
      on conflict(campaign,task,kind,author) do update set body=excluded.body,fingerprint=excluded.fingerprint`,
        [key, index, input.kind, actor, input.text, fingerprint],
      );
      return { ok: true };
    }
    const subs = await submissions(key, c);
    const entries = await sql<{
      task: number;
      author: string;
      kind: string;
      body: string;
      fingerprint: string;
    }>(
      "select task,author,kind,body,fingerprint from labelvault.entries where campaign=$1 and (kind='answer' or author=$2)",
      [key, actor],
    );
    const answers = stored.prompts.map(() => "");
    const previews = [...answers],
      notes = [...answers];
    for (const e of entries) {
      const s = subs[e.task];
      if (!s || (await hashText(e.body)) !== e.fingerprint) continue;
      if (e.kind !== "answer") {
        if (e.author === actor) notes[e.task] = e.body;
        continue;
      }
      if (e.author !== s.trainer || hex(s.answerHash) !== e.fingerprint) continue;
      if (reviewer || s.trainer === actor || (owner && s.status === Status.Settled)) answers[e.task] = e.body;
      else if (owner && s.status === Status.Accepted)
        previews[e.task] = e.body.slice(0, Math.min(180, Math.floor(e.body.length / 3))) + "…";
    }
    const reviewers = owner
      ? (
          await sql<{ wallet: string }>("select wallet from labelvault.reviewers where campaign=$1", [key])
        ).map((r) => r.wallet)
      : [];
    await sql(
      `insert into labelvault.progress(wallet,campaign,task) values($1,$2,$3)
     on conflict(wallet,campaign) do update set task=excluded.task,updated_at=now()`,
      [actor, key, index],
    );
    return {
      dataset: { name: stored.name, campaign: key, prompts: stored.prompts, answers },
      index,
      previews,
      notes,
      reviewers,
    } satisfies Remote;
  };
}
