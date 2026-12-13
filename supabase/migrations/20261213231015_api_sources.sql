-- Nový typ zdroje "api" (veřejná API portálů: Freelancer, Remotive, Himalayas, Algora)
alter table public.sources drop constraint if exists sources_type_check;
alter table public.sources
  add constraint sources_type_check
  check (type in ('mock', 'rss', 'reddit', 'html', 'api', 'email', 'manual'));
