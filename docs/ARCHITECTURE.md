# Architektura – závazná rozhodnutí

Doplněk k plánu fáze 0. Zde jsou rozhodnutí přijatá během vývoje (13. 12. 2026),
která mají přednost před původním plánem.

## Fáze 2 – AI pipeline

- **Sloučená triáž:** Scout + Judge triage běží jako **jedno** strukturované LLM volání
  (agent `triage`). Schéma nejdřív extrahuje fakta (`tech_stack`, `risk_signals`,
  `estimated_hours`, `missing_info` …) a na konci určí `triage_score` + `verdict`.
  Šetří 50 % TPM/RPD na největším objemu dat.
- **`pnpm llm:probe`** posílá na každou route reálný request s reprezentativním schématem
  (pole objektů, nullable pole) ve strict JSON schema i v json_mode a doporučí režim
  `native` / `json_mode` / `prompt` pro `config/models.json`.
- **`pnpm eval`** běží jen nad aktivními a funkčními routes – cílově 5–6 nosných routes
  napříč 4 providery (Gemini, Mistral, Groq, 1× NVIDIA/OpenRouter).
- **Neznámý rozpočet** (`budget_type = unknown`, „nabídněte cenu“) dává
  `attractiveness = unknown` a **neblokuje** zobrazení ani notifikaci. Notifikace povoluje
  `attractiveness in ('ok', 'high', 'unknown')` s označením „rozpočet neuveden“.
- **Dočasná selhání LLM** (kvóty, 429 na všech routes, timeout, síť) nezamykají zakázku:
  zůstává `pending`, zvýší se `analysis_attempts`, nastaví se `next_retry_at` (backoff).
  Do `failed` až po 3 neúspěšných pokusech.
- **Logy jsou veřejné** (veřejné repo → logy GitHub Actions). Nikdy se nelogují texty
  poptávek, pitche, obsah promptů, raw odpovědi LLM ani sazby či obsah profilu.
  Loguje se jen ID, agent, route, tokeny, latence, status a krátké kódy chyb.

## Fáze 2b – úspora tokenů

- `triage_score >= TRIAGE_THRESHOLD (75)` → jen **Full Judge** (+ Second Judge v pásmu 70–90).
- Teprve `final_score >= DISPLAY_THRESHOLD (85)` → Planner → Pitch Writer → Critic.
- **Prompt Engineer** neběží v cronu: on-demand akce v detailu zakázky,
  endpoint `/api/jobs/[id]/execution-prompt`.

## Fáze 3–5 – bezpečnost a provoz

- Všechny chráněné API endpointy (`/api/runs/dispatch`, `/api/jobs/[id]/regenerate`,
  `/api/import`, `/api/jobs/[id]/execution-prompt`) používají sdílený serverový helper
  `requireOwner()`: `supabase.auth.getClaims()` + tabulka `app_owner`. Nespoléhat jen na `proxy.ts`.
- Bookmarklet → `/import` s `postMessage` handshakem: `/import` po mountu pošle `READY`
  do `window.opener`, bookmarklet teprve pak pošle data, `/import` ověřuje `event.origin`.
- `radar.yml`: cron mimo celou hodinu (`17 * * * *`), `concurrency` s `cancel-in-progress: false`.
- Fáze 5: Resend SMTP (limit 2 e-maily/hod na Supabase Free) a týdenní záloha klíčových
  tabulek do privátního Supabase Storage bucketu (ne GitHub Artifact).
- Zdroje poptávek: viz [SOURCES.md](SOURCES.md).
