-- Hledání klientů: kraje, místní podniky a audity jejich webů.
-- Zdroje podniků: OpenStreetMap (ODbL, smí se ukládat) a Google Places (trvale jen place_id).

create table public.prospect_regions (
  code text primary key check (code ~ '^CZ-[0-9]{2}$'),
  name text not null,
  enabled boolean not null default false,
  priority smallint not null default 100,
  -- Postup sběru: okresy, které ještě čekají ({"pendingDistricts": ["CZ-412", …]})
  cursor jsonb not null default '{}'::jsonb,
  last_collected_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger prospect_regions_set_updated_at
  before update on public.prospect_regions
  for each row execute function private.set_updated_at();

create table public.businesses (
  id bigint generated always as identity primary key,
  osm_type text check (osm_type in ('node', 'way', 'relation')),
  osm_id bigint,
  google_place_id text,
  name text not null,
  category text not null check (
    category in (
      'shop', 'food', 'accommodation', 'beauty', 'crafts', 'auto', 'health', 'sport',
      'education', 'office', 'services', 'other'
    )
  ),
  region_code text not null references public.prospect_regions (code) on delete restrict,
  district text,
  municipality text,
  address text,
  lat double precision,
  lon double precision,
  website text,
  website_source text check (website_source in ('osm', 'google', 'web')),
  socials jsonb not null default '{}'::jsonb,
  phone text,
  email text,
  is_chain boolean not null default false,
  status text not null default 'new' check (
    status in (
      'new', 'audited', 'lead', 'contacted', 'replied', 'won', 'not_interested', 'ignored'
    )
  ),
  next_audit_at timestamptz,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint businesses_osm_unique unique (osm_type, osm_id),
  constraint businesses_google_unique unique (google_place_id),
  constraint businesses_identity check (osm_id is not null or google_place_id is not null)
);

create index businesses_region_status_idx on public.businesses (region_code, status);
create index businesses_next_audit_idx on public.businesses (next_audit_at)
  where is_chain = false;

create trigger businesses_set_updated_at
  before update on public.businesses
  for each row execute function private.set_updated_at();

create table public.business_audits (
  id bigint generated always as identity primary key,
  business_id bigint not null references public.businesses (id) on delete cascade,
  kind text not null check (kind in ('website', 'no_website')),
  checks jsonb not null default '[]'::jsonb,
  pagespeed jsonb,
  -- Text úvodní stránky pro AI (do UI se nezobrazuje)
  excerpt text,
  ai_output jsonb,
  opportunity_score smallint check (opportunity_score between 0 and 100),
  model text,
  route text,
  prompt_version text,
  analyzed_at timestamptz,
  created_at timestamptz not null default now()
);

create index business_audits_business_idx on public.business_audits (business_id, created_at desc);
create index business_audits_score_idx on public.business_audits (opportunity_score desc)
  where opportunity_score is not null;

-- RLS: vše jen pro vlastníka aplikace
do $$
declare
  t text;
begin
  foreach t in array array['prospect_regions', 'businesses', 'business_audits']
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

-- Nový typ běhu
alter table public.runs drop constraint if exists runs_type_check;
alter table public.runs add constraint runs_type_check
  check (type in ('fetch', 'analyze', 'notify', 'report', 'eval', 'prospect'));

-- Kraje ČR (ISO 3166-2); zapnuté první dva podle zadání
insert into public.prospect_regions (code, name, enabled, priority) values
  ('CZ-41', 'Karlovarský kraj', true, 1),
  ('CZ-32', 'Plzeňský kraj', true, 2),
  ('CZ-10', 'Hlavní město Praha', false, 100),
  ('CZ-20', 'Středočeský kraj', false, 100),
  ('CZ-31', 'Jihočeský kraj', false, 100),
  ('CZ-42', 'Ústecký kraj', false, 100),
  ('CZ-51', 'Liberecký kraj', false, 100),
  ('CZ-52', 'Královéhradecký kraj', false, 100),
  ('CZ-53', 'Pardubický kraj', false, 100),
  ('CZ-63', 'Kraj Vysočina', false, 100),
  ('CZ-64', 'Jihomoravský kraj', false, 100),
  ('CZ-71', 'Olomoucký kraj', false, 100),
  ('CZ-72', 'Zlínský kraj', false, 100),
  ('CZ-80', 'Moravskoslezský kraj', false, 100);
