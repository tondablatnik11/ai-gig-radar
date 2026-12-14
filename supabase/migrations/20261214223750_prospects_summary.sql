-- Hledání klientů: souhrn posledního auditu přímo u podniku (filtrování a řazení seznamu)
-- a pohled se statistikami krajů.

alter table public.businesses
  add column opportunity_score smallint check (opportunity_score between 0 and 100),
  add column top_finding text,
  add column last_audit_at timestamptz;

create index businesses_score_idx on public.businesses (opportunity_score desc nulls last)
  where is_chain = false;

-- security_invoker: pohled respektuje RLS volajícího (jen vlastník vidí data)
create view public.prospect_region_stats with (security_invoker = true) as
select
  region_code,
  count(*) filter (where not is_chain) as collected,
  count(*) filter (where not is_chain and last_audit_at is not null) as audited,
  count(*) filter (where status = 'lead') as leads,
  count(*) filter (where status in ('contacted', 'replied', 'won', 'not_interested')) as contacted
from public.businesses
group by region_code;
