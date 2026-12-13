-- Retry s backoffem: dočasné selhání LLM nezamyká zakázku do 'failed'
alter table public.jobs
  add column analysis_attempts smallint not null default 0
    check (analysis_attempts >= 0),
  add column next_retry_at timestamptz;

comment on column public.jobs.analysis_attempts is
  'Počet neúspěšných pokusů o AI analýzu (kvóty, 429, timeout). Po 3 pokusech -> failed.';
comment on column public.jobs.next_retry_at is
  'Nejdřívější čas dalšího pokusu o analýzu (backoff); null = hned.';

-- Fronta analýzy: pending zakázky podle času dalšího pokusu
drop index if exists public.jobs_pending_idx;
create index jobs_pending_idx on public.jobs (next_retry_at nulls first, fetched_at)
  where analysis_status = 'pending';
