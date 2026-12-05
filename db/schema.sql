-- Stage 1 tables. Safe to re-run (create if not exists).
-- All data is fictional mock data.

create table if not exists sops (
  sop_id       text primary key,
  title        text not null,
  owner        text,
  last_updated date,
  step_count   int
);

create table if not exists sop_steps (
  step_id text primary key,
  sop_id  text not null references sops(sop_id),
  step_no int  not null,
  text    text not null
);

create table if not exists threads (
  thread_id     text primary key,
  sop_id        text not null references sops(sop_id),
  channel       text,
  city          text,
  zone          text,
  thread_date   date,
  opened_at     timestamptz,
  closed_at     timestamptz,
  message_count int,
  closure_note  text
);

create table if not exists messages (
  message_id  text primary key,
  thread_id   text not null references threads(thread_id),
  seq         int  not null,
  posted_at   timestamptz,
  author      text,
  author_role text,
  text        text
);

create table if not exists tickets (
  ticket_id          text primary key,
  city               text,
  zone               text,
  sop_id             text not null references sops(sop_id),
  sop_topic          text,
  opened_at          timestamptz,
  closed_at          timestamptz,
  resolution_minutes int,
  resolution_summary text,
  status             text not null check (status in ('closed', 'reopened')),
  reopen_count       int default 0,
  slack_thread_id    text unique references threads(thread_id)
);

create table if not exists demo_queries (
  query_id   text primary key,
  query_text text not null
);

-- ---------------------------------------------------------------
-- Stage 2: extraction and comparison
-- ---------------------------------------------------------------

-- Actual steps taken in each case, extracted by the AI model from the Slack thread.
create table if not exists case_steps (
  id                bigserial primary key,
  ticket_id         text not null references tickets(ticket_id),
  thread_id         text not null references threads(thread_id),
  sop_id            text not null references sops(sop_id),
  step_order        int  not null,
  action            text not null,
  who               text,
  amount_or_limit   text,
  outcome           text not null default 'done' check (outcome in ('done', 'reversed', 'failed')),
  source_message_id text references messages(message_id),
  model             text,
  created_at        timestamptz default now(),
  unique (ticket_id, step_order)
);

-- Differences between what happened in a case and what the SOP says.
create table if not exists deviations (
  id               bigserial primary key,
  ticket_id        text not null references tickets(ticket_id),
  thread_id        text not null references threads(thread_id),
  sop_id           text not null references sops(sop_id),
  sop_step_id      text references sop_steps(step_id),
  type             text not null check (type in ('skipped', 'replaced', 'added', 'reordered', 'changed_limit')),
  case_step_orders int[],
  description      text not null,
  pattern_key      text not null,
  model            text,
  created_at       timestamptz default now()
);

-- Remembers which input each AI call was made for, so unchanged cases are not re-sent.
create table if not exists pipeline_cache (
  stage      text not null,
  ticket_id  text not null references tickets(ticket_id),
  input_hash text not null,
  created_at timestamptz default now(),
  primary key (stage, ticket_id)
);

-- Added in the tightened compare prompt: the message quote that shows the deviation.
alter table deviations add column if not exists evidence text;

-- ---------------------------------------------------------------
-- Stage 3: gap detection and drafts
-- ---------------------------------------------------------------

-- Deviations grouped by meaning (one AI grouping call per SOP).
create table if not exists deviation_clusters (
  id          bigserial primary key,
  sop_id      text not null references sops(sop_id),
  sop_step_id text references sop_steps(step_id),
  label       text not null,
  summary     text,
  case_count  int default 0,   -- distinct NON-reopened cases that share it
  failed_count int default 0,  -- distinct reopened cases that share it ("failed fix")
  threshold   int,
  is_gap      boolean default false,
  contested   boolean default false, -- a gap that also has a failed fix
  created_at  timestamptz default now()
);

alter table deviations add column if not exists cluster_id bigint references deviation_clusters(id) on delete set null;
alter table deviations add column if not exists dismissed_reason text;

-- Draft SOP updates. Approve / edit / reject happens in the web app (Stage 4).
create table if not exists sop_proposals (
  id               bigserial primary key,
  cluster_id       bigint references deviation_clusters(id) on delete set null,
  sop_id           text not null references sops(sop_id),
  sop_step_id      text references sop_steps(step_id),
  old_step_text    text,
  new_step_text    text not null,
  change_type      text not null check (change_type in ('modify', 'replace', 'insert_after')),
  rationale        text,
  conditions       text[],
  failed_fix_lesson text,
  evidence         jsonb,      -- every quote: ticket, thread, message, quote
  failed_fix       jsonb,      -- reopened cases that used the practice
  ticket_ids       text[],
  contested        boolean default false,
  status           text not null default 'pending' check (status in ('pending', 'approved', 'edited', 'rejected')),
  reject_reason    text,
  reviewed_at      timestamptz,
  model            text,
  created_at       timestamptz default now()
);

-- Every approved change creates a new version of the SOP. Version 1 is the loaded SOP.
create table if not exists sop_versions (
  id          bigserial primary key,
  sop_id      text not null references sops(sop_id),
  version_no  int not null,
  change_note text,
  proposal_id bigint references sop_proposals(id) on delete set null,
  steps       jsonb not null,
  created_at  timestamptz default now(),
  unique (sop_id, version_no)
);

-- Saved AI answers for grouping and drafting, so unchanged input is not re-sent.
create table if not exists ai_cache (
  stage      text not null,
  input_hash text not null,
  result     jsonb not null,
  created_at timestamptz default now(),
  primary key (stage, input_hash)
);

-- ---------------------------------------------------------------
-- Stage 4: web app
-- ---------------------------------------------------------------

-- One row per "Run analysis" click. stages holds the status of each pipeline stage.
create table if not exists pipeline_runs (
  id            bigserial primary key,
  status        text not null default 'running' check (status in ('running', 'done', 'failed')),
  fresh         boolean default false,
  current_stage text,
  stages        jsonb not null default '{}'::jsonb,
  error         text,
  started_at    timestamptz default now(),
  finished_at   timestamptz
);

-- ---------------------------------------------------------------
-- Stage 5: live connections (Google Docs and Sheet, Slack)
-- ---------------------------------------------------------------

-- Where each SOP lives in Google Docs.
alter table sops add column if not exists doc_id  text;
alter table sops add column if not exists doc_url text;

-- Writing an approved change back into the Google Doc. doc_status: null (not tried), ok, failed.
alter table sop_proposals add column if not exists doc_status     text;
alter table sop_proposals add column if not exists doc_error      text;
alter table sop_proposals add column if not exists doc_url        text;
alter table sop_proposals add column if not exists applied_step_id text; -- the step that was changed or added

-- One row per connection: when it last synced and what it found.
create table if not exists sources (
  source         text primary key,   -- docs, sheet, slack
  status         text,               -- ok, failed, never
  last_synced_at timestamptz,
  message        text,
  counts         jsonb default '{}'::jsonb,
  error          text
);

-- Which Slack message (ts) holds which seeded thread or message, so a sync maps Slack back to our IDs.
create table if not exists slack_seed (
  kind text not null,                -- thread or message
  key  text not null,                -- thread_id or message_id
  ts   text not null,
  channel text,
  primary key (kind, key)
);
