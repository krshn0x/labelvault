-- Access is through the Next.js server over a private PostgreSQL connection.
-- No browser role receives table access. Wallet permissions are checked against Devnet on each request.
begin;
create schema if not exists labelvault;
revoke all on schema labelvault from public;
create table if not exists labelvault.challenges (
  id text primary key, wallet text not null, message text not null, expires timestamptz not null
);
create index if not exists lv_expiry on labelvault.challenges (expires);
create table if not exists labelvault.profiles (
  wallet text primary key, last_login timestamptz not null default now()
);
create table if not exists labelvault.sessions (
  digest text primary key, wallet text not null references labelvault.profiles, expires timestamptz not null
);
create index if not exists lv_session_expiry on labelvault.sessions (expires);
create table if not exists labelvault.campaigns (
  address text primary key, owner text not null, name text not null check(char_length(name) between 1 and 90),
  prompts jsonb not null check(jsonb_typeof(prompts)='array' and jsonb_array_length(prompts) between 1 and 200),
  created_at timestamptz not null default now()
);
create index if not exists lv_owner on labelvault.campaigns (owner);
create table if not exists labelvault.reviewers (
  campaign text not null references labelvault.campaigns, wallet text not null,
  primary key(campaign,wallet)
);
create index if not exists lv_review_wallet on labelvault.reviewers (wallet);
create table if not exists labelvault.entries (
  campaign text not null references labelvault.campaigns, task integer not null check(task between 0 and 199),
  kind text not null check(kind in ('answer','review','veto')),
  author text not null, body text not null check(char_length(body) between 1 and 8000),
  fingerprint text not null check(length(fingerprint)=64),
  primary key(campaign, task, kind, author)
);
create table if not exists labelvault.progress (
  campaign text not null references labelvault.campaigns, wallet text not null, task integer not null check(task between 0 and 199),
  updated_at timestamptz not null default now(), primary key(wallet,campaign)
);
revoke all on all tables in schema labelvault from public;
alter table labelvault.challenges enable row level security;
alter table labelvault.sessions enable row level security;
alter table labelvault.profiles enable row level security;
alter table labelvault.campaigns enable row level security;
alter table labelvault.reviewers enable row level security;
alter table labelvault.entries enable row level security;
alter table labelvault.progress enable row level security;
commit;
