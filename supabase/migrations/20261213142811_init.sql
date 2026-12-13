-- =====================================================================================
-- AI Gig Radar – výchozí schéma (fáze 1)
-- Konvence: PK bigint identity, timestamptz, text + CHECK místo enumů, index na každém FK,
-- RLS na všech tabulkách s jedinou policy "jen vlastník aplikace".
-- Tabulka job_embeddings (pgvector) vznikne až ve fázi 6a.
-- =====================================================================================

create schema if not exists private;
create extension if not exists unaccent with schema extensions;

-- -------------------------------------------------------------------------------------
-- Pomocné funkce
-- -------------------------------------------------------------------------------------

-- Immutable obal nad unaccent, aby šel použít v generovaném sloupci (fulltext bez diakritiky)
create or replace function private.immutable_unaccent(input text)
returns text
language sql
immutable
parallel safe
strict
set search_path = ''
as $$
  select extensions.unaccent('extensions.unaccent'::regdictionary, input);
$$;

-- Automatická aktualizace updated_at
create or replace function private.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

-- -------------------------------------------------------------------------------------
-- Vlastník aplikace (allowlist) + kontrola v RLS
-- -------------------------------------------------------------------------------------

create table public.app_owner (
  user_id uuid primary key references auth.users (id) on delete cascade,
  created_at timestamptz not null default now()
);

-- Security definer: čte app_owner bez ohledu na RLS, ale vždy jen pro volajícího uživatele
create or replace function private.is_owner()
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.app_owner where user_id = (select auth.uid())
  );
$$;

revoke all on function private.is_owner() from public;
grant usage on schema private to authenticated, service_role;
grant execute on function private.is_owner() to authenticated, service_role;
grant execute on function private.immutable_unaccent(text) to authenticated, service_role;

-- -------------------------------------------------------------------------------------
-- Profil "Můj AI stack" – insert-only verzování
-- -------------------------------------------------------------------------------------

create table public.profile (
  version integer primary key check (version > 0),
  data jsonb not null,
  note text,
  created_at timestamptz not null default now()
);

-- Uloží novou verzi profilu a vrátí její číslo
create or replace function public.save_profile(p_data jsonb, p_note text default null)
returns integer
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v_version integer;
begin
  -- Zámek proti souběžnému uložení dvou verzí se stejným číslem
  lock table public.profile in share row exclusive mode;
  select coalesce(max(version), 0) + 1 into v_version from public.profile;
  insert into public.profile (version, data, note) values (v_version, p_data, p_note);
  return v_version;
end;
$$;

-- -------------------------------------------------------------------------------------
-- Zdroje poptávek
-- -------------------------------------------------------------------------------------

create table public.sources (
  id bigint generated always as identity primary key,
  slug text not null unique check (slug ~ '^[a-z0-9][a-z0-9-]*$'),
  name text not null,
  type text not null check (type in ('mock', 'rss', 'reddit', 'html', 'email', 'manual')),
  config jsonb not null default '{}'::jsonb,
  enabled boolean not null default true,
  language text check (language in ('cs', 'en', 'mixed')),
  http_cache jsonb not null default '{}'::jsonb,
  last_run_at timestamptz,
  last_status text check (last_status in ('ok', 'partial', 'failed', 'blocked')),
  last_error text,
  error_count integer not null default 0 check (error_count >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger sources_set_updated_at
  before update on public.sources
  for each row execute function private.set_updated_at();

-- -------------------------------------------------------------------------------------
-- Běhy (fetch / analyze / notify / report / eval)
-- -------------------------------------------------------------------------------------

create table public.runs (
  id bigint generated always as identity primary key,
  type text not null check (type in ('fetch', 'analyze', 'notify', 'report', 'eval')),
  trigger text not null default 'local' check (trigger in ('cron', 'manual', 'local', 'ui')),
  source_id bigint references public.sources (id) on delete set null,
  status text not null default 'running' check (status in ('running', 'ok', 'partial', 'failed')),
  started_at timestamptz not null default now(),
  finished_at timestamptz,
  items_found integer not null default 0 check (items_found >= 0),
  items_new integer not null default 0 check (items_new >= 0),
  items_analyzed integer not null default 0 check (items_analyzed >= 0),
  errors jsonb not null default '[]'::jsonb,
  tokens_in integer not null default 0,
  tokens_out integer not null default 0,
  cost_usd numeric(12, 6) not null default 0,
  meta jsonb not null default '{}'::jsonb
);

create index runs_started_at_idx on public.runs (started_at desc);
create index runs_source_id_idx on public.runs (source_id);

-- -------------------------------------------------------------------------------------
-- Poptávky (normalizované)
-- -------------------------------------------------------------------------------------

create table public.jobs (
  id bigint generated always as identity primary key,
  source_id bigint not null references public.sources (id) on delete restrict,
  external_id text not null,
  url text,
  title text not null,
  description text not null default '',
  budget_min numeric(12, 2) check (budget_min >= 0),
  budget_max numeric(12, 2) check (budget_max >= 0),
  currency text check (currency ~ '^[A-Z]{3}$'),
  budget_type text not null default 'unknown' check (budget_type in ('fixed', 'hourly', 'unknown')),
  language text,
  posted_at timestamptz,
  fetched_at timestamptz not null default now(),
  content_hash text not null,
  raw jsonb not null default '{}'::jsonb,
  -- CRM stav
  status text not null default 'new'
    check (status in ('new', 'contacted', 'negotiating', 'won', 'lost', 'archived')),
  -- Stav AI zpracování (nezávislý na CRM)
  analysis_status text not null default 'pending'
    check (analysis_status in ('pending', 'prefiltered', 'triaged', 'analyzed', 'failed')),
  prefilter_reason text,
  duplicate_of bigint references public.jobs (id) on delete set null,
  -- Denormalizované výsledky hodnocení pro rychlé filtrování seznamu
  triage_score smallint check (triage_score between 0 and 100),
  final_score smallint check (final_score between 0 and 100),
  uncertain boolean not null default false,
  category text,
  estimated_hours_likely numeric(8, 2) check (estimated_hours_likely >= 0),
  attractiveness text check (attractiveness in ('low', 'ok', 'high', 'unknown')),
  effective_hourly_rate_czk numeric(12, 2),
  -- Rozšíření (fáze 6), založené dopředu
  risk_level text check (risk_level in ('none', 'low', 'medium', 'high')),
  risk_signals jsonb not null default '[]'::jsonb,
  priority_score numeric(6, 2),
  bids_count integer check (bids_count >= 0),
  notes text,
  -- Fulltext bez diakritiky (CZ i EN), konfigurace 'simple'
  search tsvector generated always as (
    to_tsvector(
      'simple'::regconfig,
      private.immutable_unaccent(coalesce(title, '') || ' ' || coalesce(description, ''))
    )
  ) stored,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint jobs_source_external_unique unique (source_id, external_id),
  constraint jobs_budget_range check (
    budget_min is null or budget_max is null or budget_max >= budget_min
  ),
  constraint jobs_not_self_duplicate check (duplicate_of is null or duplicate_of <> id)
);

-- Pozn.: index na source_id pokrývá unikátní index (source_id, external_id)
create index jobs_content_hash_idx on public.jobs (content_hash);
create index jobs_duplicate_of_idx on public.jobs (duplicate_of);
create index jobs_status_idx on public.jobs (status);
create index jobs_final_score_idx on public.jobs (final_score desc nulls last);
create index jobs_posted_at_idx on public.jobs (posted_at desc nulls last);
create index jobs_pending_idx on public.jobs (fetched_at) where analysis_status = 'pending';
create index jobs_search_idx on public.jobs using gin (search);

create trigger jobs_set_updated_at
  before update on public.jobs
  for each row execute function private.set_updated_at();

-- -------------------------------------------------------------------------------------
-- Historie stavů CRM (zapisuje trigger, takže se žádná změna neztratí)
-- -------------------------------------------------------------------------------------

create table public.pipeline_events (
  id bigint generated always as identity primary key,
  job_id bigint not null references public.jobs (id) on delete cascade,
  from_status text,
  to_status text not null,
  note text,
  created_at timestamptz not null default now()
);

create index pipeline_events_job_idx on public.pipeline_events (job_id, created_at);

create or replace function private.log_job_status_change()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if new.status is distinct from old.status then
    insert into public.pipeline_events (job_id, from_status, to_status, note)
    values (
      new.id,
      old.status,
      new.status,
      -- poznámku předává public.change_job_status přes lokální nastavení transakce
      nullif(current_setting('app.status_note', true), '')
    );
  end if;
  return new;
end;
$$;

create trigger jobs_log_status_change
  after update of status on public.jobs
  for each row execute function private.log_job_status_change();

-- Změna CRM stavu s volitelnou poznámkou (RLS platí, funkce běží s právy volajícího)
create or replace function public.change_job_status(
  p_job_id bigint,
  p_status text,
  p_note text default null
)
returns void
language plpgsql
security invoker
set search_path = ''
as $$
begin
  perform set_config('app.status_note', coalesce(p_note, ''), true);
  update public.jobs set status = p_status where id = p_job_id;
  if not found then
    raise exception 'Poptávka % neexistuje nebo k ní nemáte přístup', p_job_id
      using errcode = 'P0002';
  end if;
end;
$$;

-- -------------------------------------------------------------------------------------
-- Výsledky LLM hodnocení
-- -------------------------------------------------------------------------------------

create table public.analyses (
  id bigint generated always as identity primary key,
  job_id bigint not null references public.jobs (id) on delete cascade,
  run_id bigint references public.runs (id) on delete set null,
  stage text not null check (stage in ('triage', 'full')),
  agent text not null,
  model text not null,
  route text,
  prompt_version text not null,
  profile_version integer references public.profile (version) on delete restrict,
  feasibility_score smallint check (feasibility_score between 0 and 100),
  confidence numeric(3, 2) check (confidence between 0 and 1),
  estimated_hours_min numeric(8, 2) check (estimated_hours_min >= 0),
  estimated_hours_likely numeric(8, 2) check (estimated_hours_likely >= 0),
  estimated_hours_max numeric(8, 2) check (estimated_hours_max >= 0),
  effective_hourly_rate_czk numeric(12, 2),
  attractiveness text check (attractiveness in ('low', 'ok', 'high', 'unknown')),
  category text,
  verdict text check (verdict in ('reject', 'maybe', 'strong')),
  reasoning text,
  missing_info jsonb not null default '[]'::jsonb,
  output jsonb not null default '{}'::jsonb,
  tokens_in integer,
  tokens_out integer,
  cost_usd numeric(12, 6) not null default 0,
  latency_ms integer,
  created_at timestamptz not null default now()
);

create index analyses_job_idx on public.analyses (job_id, created_at desc);
create index analyses_run_idx on public.analyses (run_id);
create index analyses_profile_version_idx on public.analyses (profile_version);

-- -------------------------------------------------------------------------------------
-- Plán + pitch + exekuční prompty
-- -------------------------------------------------------------------------------------

create table public.proposals (
  id bigint generated always as identity primary key,
  job_id bigint not null references public.jobs (id) on delete cascade,
  analysis_id bigint references public.analyses (id) on delete set null,
  action_plan jsonb not null default '[]'::jsonb,
  risks jsonb not null default '[]'::jsonb,
  clarifying_questions jsonb not null default '[]'::jsonb,
  execution_prompts jsonb not null default '[]'::jsonb,
  pitch_text text,
  pitch_language text,
  pitch_style text check (pitch_style in ('short', 'detailed', 'with_sample', 'question_first')),
  edited_pitch_text text,
  critic_score smallint check (critic_score between 0 and 100),
  critic_review jsonb,
  regeneration_note text,
  prompt_version text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index proposals_job_idx on public.proposals (job_id, created_at desc);
create index proposals_analysis_idx on public.proposals (analysis_id);

create trigger proposals_set_updated_at
  before update on public.proposals
  for each row execute function private.set_updated_at();

-- -------------------------------------------------------------------------------------
-- Mezivýsledky agentů a jednotlivá LLM volání (každý pokus včetně fallbacků)
-- -------------------------------------------------------------------------------------

create table public.agent_runs (
  id bigint generated always as identity primary key,
  run_id bigint references public.runs (id) on delete set null,
  job_id bigint references public.jobs (id) on delete cascade,
  agent text not null,
  iteration smallint not null default 1 check (iteration >= 1),
  model text,
  route text,
  prompt_version text,
  input_hash text not null,
  output jsonb,
  status text not null check (status in ('ok', 'invalid', 'failed', 'skipped')),
  error text,
  tokens_in integer,
  tokens_out integer,
  latency_ms integer,
  created_at timestamptz not null default now()
);

create index agent_runs_job_idx on public.agent_runs (job_id, created_at);
create index agent_runs_run_idx on public.agent_runs (run_id);

create table public.llm_calls (
  id bigint generated always as identity primary key,
  run_id bigint references public.runs (id) on delete set null,
  agent_run_id bigint references public.agent_runs (id) on delete set null,
  agent text,
  route text not null,
  provider text not null,
  model text not null,
  status text not null check (
    status in ('ok', 'rate_limited', 'http_error', 'timeout', 'invalid_json', 'rejected')
  ),
  http_status smallint,
  error text,
  tokens_in integer,
  tokens_out integer,
  cached_tokens integer,
  latency_ms integer,
  cost_usd numeric(12, 6) not null default 0,
  created_at timestamptz not null default now()
);

-- Počítání denních kvót per provider/route
create index llm_calls_provider_created_idx on public.llm_calls (provider, created_at);
create index llm_calls_route_created_idx on public.llm_calls (route, created_at);
create index llm_calls_run_idx on public.llm_calls (run_id);
create index llm_calls_agent_run_idx on public.llm_calls (agent_run_id);

-- -------------------------------------------------------------------------------------
-- Notifikace (UNIQUE brání duplicitám)
-- -------------------------------------------------------------------------------------

create table public.notifications (
  id bigint generated always as identity primary key,
  job_id bigint references public.jobs (id) on delete cascade,
  channel text not null check (channel in ('telegram', 'email')),
  kind text not null check (
    kind in ('job_alert', 'daily_summary', 'budget_stop', 'weekly_report', 'run_failure')
  ),
  dedupe_key text not null,
  payload jsonb not null default '{}'::jsonb,
  sent_at timestamptz not null default now(),
  constraint notifications_dedupe_unique unique (channel, kind, dedupe_key)
);

create index notifications_job_idx on public.notifications (job_id);

-- -------------------------------------------------------------------------------------
-- Eval set (ground truth)
-- -------------------------------------------------------------------------------------

create table public.eval_cases (
  id bigint generated always as identity primary key,
  slug text not null unique,
  job_snapshot jsonb not null,
  expected_verdict text not null check (expected_verdict in ('suitable', 'unsuitable')),
  expected_score_min smallint check (expected_score_min between 0 and 100),
  expected_score_max smallint check (expected_score_max between 0 and 100),
  expected_risk_level text check (expected_risk_level in ('none', 'low', 'medium', 'high')),
  tags text[] not null default '{}',
  origin text not null default 'seed' check (origin in ('seed', 'feedback')),
  source_job_id bigint references public.jobs (id) on delete set null,
  note text,
  created_at timestamptz not null default now(),
  constraint eval_cases_score_range check (
    expected_score_min is null or expected_score_max is null
    or expected_score_min <= expected_score_max
  )
);

create index eval_cases_source_job_idx on public.eval_cases (source_job_id);

-- -------------------------------------------------------------------------------------
-- Rozšíření fáze 6 (G1, G3, G4, G8) – tabulky založené dopředu
-- -------------------------------------------------------------------------------------

create table public.feedback (
  id bigint generated always as identity primary key,
  job_id bigint not null references public.jobs (id) on delete cascade,
  decision text not null check (
    decision in ('archived', 'lost', 'won', 'ai_wrong_suitable', 'ai_wrong_unsuitable')
  ),
  reason_code text check (
    reason_code in (
      'low_budget', 'out_of_skills', 'suspicious_client', 'no_capacity',
      'client_no_reply', 'chose_cheaper', 'custom'
    )
  ),
  note text,
  ai_was_wrong boolean not null default false,
  created_at timestamptz not null default now()
);

create index feedback_job_idx on public.feedback (job_id, created_at desc);

create table public.samples (
  id bigint generated always as identity primary key,
  job_id bigint not null references public.jobs (id) on delete cascade,
  type text not null,
  storage_path text,
  content text,
  critic_score smallint check (critic_score between 0 and 100),
  critic_review jsonb,
  model text,
  created_at timestamptz not null default now()
);

create index samples_job_idx on public.samples (job_id, created_at desc);

create table public.work_logs (
  id bigint generated always as identity primary key,
  job_id bigint not null references public.jobs (id) on delete cascade,
  step text,
  minutes integer not null check (minutes > 0),
  started_at timestamptz,
  note text,
  created_at timestamptz not null default now()
);

create index work_logs_job_idx on public.work_logs (job_id, created_at);

create table public.outcomes (
  job_id bigint primary key references public.jobs (id) on delete cascade,
  actual_hours numeric(8, 2) check (actual_hours >= 0),
  invoiced_amount numeric(12, 2) check (invoiced_amount >= 0),
  currency text check (currency ~ '^[A-Z]{3}$'),
  client_rating smallint check (client_rating between 1 and 5),
  completed_at timestamptz,
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger outcomes_set_updated_at
  before update on public.outcomes
  for each row execute function private.set_updated_at();

create table public.market_reports (
  id bigint generated always as identity primary key,
  week_start date not null unique,
  metrics jsonb not null,
  summary text,
  model text,
  created_at timestamptz not null default now()
);

-- -------------------------------------------------------------------------------------
-- Row Level Security: všechno jen pro vlastníka; anon nemá k ničemu přístup.
-- service_role (CI, skripty) RLS obchází.
-- -------------------------------------------------------------------------------------

do $$
declare
  t text;
begin
  foreach t in array array[
    'profile', 'sources', 'runs', 'jobs', 'pipeline_events', 'analyses', 'proposals',
    'agent_runs', 'llm_calls', 'notifications', 'eval_cases', 'feedback', 'samples',
    'work_logs', 'outcomes', 'market_reports'
  ]
  loop
    execute format('alter table public.%I enable row level security', t);
    execute format(
      'create policy %I on public.%I for all to authenticated '
      'using ((select private.is_owner())) with check ((select private.is_owner()))',
      t || '_owner_all', t
    );
  end loop;
end;
$$;

-- app_owner: uživatel smí vidět jen svůj vlastní záznam (UI tím ověřuje oprávnění)
alter table public.app_owner enable row level security;
create policy app_owner_select_self on public.app_owner
  for select to authenticated
  using (user_id = (select auth.uid()));

-- Obrana do hloubky: anon nemá žádná práva na tabulky, sekvence ani funkce v public
revoke all on all tables in schema public from anon;
revoke all on all sequences in schema public from anon;
revoke all on all functions in schema public from anon;
alter default privileges in schema public revoke all on tables from anon;
alter default privileges in schema public revoke all on sequences from anon;
alter default privileges in schema public revoke all on functions from anon;
