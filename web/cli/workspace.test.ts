import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { test, after, before } from "node:test";
import { generateKeyPairSigner, signBytes, type Address } from "@solana/kit";
import { PGlite } from "@electric-sql/pglite";
import type { Query } from "../server/database";
import { authentication } from "../server/auth";
import { workspace } from "../server/workspace";
import { APPROVAL_WINDOW, chain, hashText, unhex, toBase64, type Rpc } from "../shared/chain";
import { SubmissionStatus as Status } from "../shared/generated";
import { actions, type Remote } from "../shared/workspace";
import type { CampaignRow } from "../shared/discovery";

const pg = new PGlite();
const sql: Query = async <R extends Record<string, unknown>>(
  statement: string,
  params?: (string | number)[],
) => (await pg.query<R>(statement, params)).rows;
before(async () => {
  const migration = await readFile(
    new URL("../../supabase/migrations/202612290001_workspace.sql", import.meta.url),
    "utf8",
  );
  await pg.exec(migration);
  await pg.exec(migration);
});
after(async () => {
  await pg.close();
});
test("wallet login binds signatures to origin, session and wallet, rejects replay and expiry", async () => {
  const wallet = await generateKeyPairSigner(),
    second = await generateKeyPairSigner();
  const login = authentication(sql, "https://test.invalid", wallet.address);
  const other = authentication(sql, "https://test.invalid", second.address);
  const forged = authentication(sql, "https://other.invalid", wallet.address);
  const sign = async (message: string) =>
    toBase64(await signBytes(wallet.keyPair.privateKey, new TextEncoder().encode(message)));
  const { id, message } = await login.challenge();
  const sig = await sign(message);
  await assert.rejects(other.verify(id, sig));
  await assert.rejects(forged.verify(id, sig));
  const token = await login.verify(id, sig);
  assert(await login.valid(token));
  assert(!(await other.valid(token)));
  assert(!(await forged.valid(token)));
  await assert.rejects(login.verify(id, sig));
  await login.logout(token);
  assert(!(await login.valid(token)));
  const bad = await login.challenge();
  await assert.rejects(login.verify(bad.id, await sign("wrong message")));
  const expired = await login.challenge();
  await pg.exec("update labelvault.challenges set expires=now()-interval '1 minute'");
  await assert.rejects(login.verify(expired.id, await sign(expired.message)));
});
test("verified owner sync, role isolation, review sharing, revocation, separate device resume and settlement", async () => {
  const [owner, labeller, peer, reviewer, stranger, campaign] = await Promise.all(
    Array.from({ length: 6 }, async () => (await generateKeyPairSigner()).address),
  );
  const trainers = new Set([labeller, peer]),
    approved = new Set([reviewer, labeller]);
  const text = "correct label",
    note = "well supported";
  const sub = {
    trainer: labeller,
    taskIndex: 0,
    answerHash: unhex(await hashText(text)),
    status: Status.AwaitingReview,
  };
  const record = { owner, taskCount: 2, submittedCount: 1, approvalWindowSecs: APPROVAL_WINDOW, status: 0 };
  const ledger = {
    campaign: async () => record,
    trainerAccess: async (_: Address, a: Address) => trainers.has(a),
    reviewer: async (a: Address) => approved.has(a),
    submissions: async () => [sub, null],
    review: async () => ({ noteHash: unhex(await hashText(note)) }),
  } as unknown as ReturnType<typeof chain>;
  const run = (actor: Address) => workspace(sql, {} as Rpc, actor, ledger, async () => []);
  const load = async (actor: Address, index?: number) =>
    (await run(actor)({ action: "load", campaign, index })) as Remote;
  const publish = { action: "publish", name: "Support", prompts: ["One", "Two"], campaign } as const;
  await assert.rejects(run(stranger)(actions.parse(publish)));
  await assert.rejects(run(owner)(actions.parse({ ...publish, prompts: ["One"] })));
  await run(owner)(actions.parse(publish));
  await run(owner)(actions.parse(publish));
  await assert.rejects(run(owner)(actions.parse({ ...publish, prompts: ["Changed", "Two"] })));
  assert.equal((await load(owner, 1)).index, 1);
  assert.equal((await load(owner)).index, 1);
  assert.equal((await load(labeller)).index, 0);
  await assert.rejects(load(stranger));
  await assert.rejects(load(reviewer));
  const share = { action: "share", campaign, target: reviewer, revoke: false } as const;
  await assert.rejects(run(peer)(share));
  await assert.rejects(run(owner)({ ...share, target: labeller }));
  await run(owner)(share);
  const list = (await run(reviewer)({ action: "list" })) as { rows: CampaignRow[] };
  assert.equal(list.rows[0].role, "reviewer");
  assert.equal(list.rows[0].name, "Support");
  const entry = { action: "entry", kind: "answer", campaign, index: 0, text } as const;
  await assert.rejects(run(labeller)({ ...entry, text: "tamper" }));
  await assert.rejects(run(peer)(entry));
  await run(labeller)(entry);
  assert.equal((await load(peer)).dataset.answers[0], "");
  assert.equal((await load(reviewer)).dataset.answers[0], text);
  await run(reviewer)({ ...entry, kind: "review", text: note });
  assert.equal((await load(reviewer)).notes[0], note);
  assert.equal((await load(owner)).notes[0], "");
  assert(!JSON.stringify(await load(owner)).includes(text));
  sub.status = Status.Accepted;
  const preview = await load(owner);
  assert(preview.previews[0].endsWith("…"));
  assert(!JSON.stringify(preview).includes(text));
  sub.status = Status.Settled;
  assert.equal((await load(owner)).dataset.answers[0], text);
  trainers.delete(labeller);
  await assert.rejects(load(labeller));
  await assert.rejects(run(owner)({ ...share, target: labeller }));
  approved.delete(reviewer);
  await assert.rejects(load(reviewer));
  approved.add(reviewer);
  await run(owner)({ ...share, revoke: true });
  await assert.rejects(load(reviewer));
});
