# AI Gig Radar

Osobní radar freelance poptávek: každou hodinu stáhne poptávky z legitimních zdrojů, free LLM
modely je ohodnotí proti profilu („Můj AI stack“) a na silné kandidáty upozorní na Telegramu.
Aplikace je za přihlášením (magic link, jediný vlastník, RLS na všech tabulkách).

Produkce: <https://ai-gig-radar.vercel.app> · Actions: hodinový `radar.yml`, týdenní `backup.yml`.

```
GitHub Actions (radar.yml, každou hodinu v :17)        Vercel (Next.js 16)
  pnpm radar:run --no-ai   sběr ze zapnutých zdrojů      /overview, /jobs, /jobs/[id],
                           webtrh, Freelancer,           /pipeline, /sources, /runs, /import
                           Himalayas, Algora bounty
  pnpm pipeline:run        pre-filtr + AI triáž          „Spustit teď“ → workflow_dispatch
  pnpm notify:run          Telegram upozornění
                 └───────────────► Supabase ◄──────────────┘
                    Postgres + RLS · Auth · Storage (zálohy)
```

Podrobnosti: [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md), zdroje a jejich ověření:
[docs/SOURCES.md](docs/SOURCES.md).

## Lokální vývoj

Potřeba: Node 24 (`.nvmrc`), pnpm 11.

```bash
pnpm install
cp .env.example .env.local   # vyplnit (viz níže)
pnpm db:push                 # migrace do Supabase
pnpm db:seed                 # vlastník, zdroje, výchozí profil
pnpm dev                     # http://localhost:3000
```

| Skript                   | Co dělá                                                           |
| ------------------------ | ----------------------------------------------------------------- |
| `pnpm radar:run --no-ai` | stáhne poptávky ze zapnutých zdrojů (`--source=webtrh` jen jeden) |
| `pnpm pipeline:run`      | pre-filtr + AI triáž čekajících poptávek (`--limit`, `--job`)     |
| `pnpm notify:run`        | Telegram upozornění (`--test` zkušební zpráva, `--dry-run`)       |
| `pnpm telegram:chat-id`  | vypíše ID chatu, kam má bot posílat zprávy                        |
| `pnpm db:backup`         | záloha klíčových tabulek do privátního bucketu `backups`          |
| `pnpm llm:probe`         | ověří klíče a limity všech LLM routes                             |
| `pnpm eval`              | změří přesnost triáže nad `eval/cases.json`                       |
| `pnpm auth:link`         | přihlašovací odkaz bez e-mailu (jen lokální vývoj)                |

Kontroly před každým commitem: `pnpm typecheck && pnpm lint && pnpm test && pnpm build`
(+ `pnpm test:db` proti Supabase).

## Hledání klientů

Záložka **Klienti** hledá místní podniky (obchody, restaurace, ubytování, služby), kterým by
pomohl nový nebo lepší web či sociální sítě. Postupuje po krajích. Výchozí zapnuté kraje jsou Karlovarský a Plzeňský,
další se zapínají v UI.

- **Sběr:** `pnpm prospects:run --step=collect`. Data jsou z OpenStreetMap (© přispěvatelé OpenStreetMap,
  licence ODbL) přes Overpass API. Za běh se zpracují 3 obvody ORP. Neúspěšný obvod doběhne
  příště a hotový kraj se sbírá znovu po 30 dnech. Řetězce se vynechávají (`config/chains.json`).
- **Plán:** workflow `.github/workflows/prospects.yml` běží každé 3 hodiny a lze ho spustit i ručně
  (kroky `collect | audit | ai`, volitelně kraj).
- **Oslovení:** aplikace nic neodesílá. Připraví podklady a zprávu, kterou uživatel pošle sám.

## Nasazení

### 1. Supabase

1. Vytvořit projekt (region EU), v **Authentication → Sign In / Providers** vypnout
   „Allow new users to sign up“.
2. **Authentication → URL Configuration:** Site URL = produkční URL z Vercelu, do Redirect URLs
   přidat `https://<vercel-domena>/auth/confirm`.
3. `pnpm db:push` (migrace včetně RLS a bucketu `backups`) a `pnpm db:seed` s `OWNER_EMAIL`.
4. **E-maily (doporučeno):** vestavěné SMTP Supabase pošle jen pár e-mailů za hodinu a jen na
   adresy členů týmu. Pro spolehlivý magic link nastavit vlastní SMTP – např. Resend:
   ověřit doménu v Resendu, pak **Authentication → Emails → SMTP Settings**: host
   `smtp.resend.com`, port `465`, user `resend`, heslo = Resend API klíč.

### 2. GitHub (veřejné repo)

1. Push repa, v **Settings → Code security** zapnout Secret scanning + Push protection.
2. **Settings → Secrets and variables → Actions → Secrets:**
   `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`, `SUPABASE_SERVICE_ROLE_KEY`,
   LLM klíče (`GEMINI_API_KEY`, `GROQ_API_KEY`, `CEREBRAS_API_KEY`, `MISTRAL_DIRECT_API_KEY`,
   `NVIDIA_NEMOTRON_API_KEY`, `NVIDIA_KIMI_API_KEY`, `NVIDIA_MISTRAL_API_KEY`, `OPENROUTER_API_KEY`),
   `TELEGRAM_BOT_TOKEN`, `TELEGRAM_CHAT_ID`.
3. **Variables:** `APP_BASE_URL` (produkční URL – odkazy v Telegramu), volitelně
   `NOTIFY_THRESHOLD`.
4. Workflow: `ci.yml` (kontroly), `radar.yml` (každou hodinu), `backup.yml` (pondělí 03:41 UTC).
   GitHub ve veřejném repu vypne plánované workflow po 60 dnech bez commitu – pošle e-mail,
   stačí je v záložce Actions znovu zapnout.

### 3. Vercel

1. Importovat repo, Root Directory `apps/web` (framework Next.js), Node 24.
2. Env proměnné: `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY`,
   `APP_BASE_URL` (produkční URL), pro „Spustit teď“ `GITHUB_DISPATCH_TOKEN` (fine-grained PAT jen
   pro toto repo, oprávnění **Actions: Read and write**) a `GITHUB_REPOSITORY` (`owner/repo`).
   `SUPABASE_SERVICE_ROLE_KEY` web nepotřebuje – do Vercelu ho nedávat.
3. Pozor: Vercel Hobby je podle podmínek jen pro nekomerční osobní použití.

### 4. Telegram bot

1. V Telegramu napsat `@BotFather` → `/newbot` → token do `TELEGRAM_BOT_TOKEN`.
2. Napsat svému botovi libovolnou zprávu, spustit `pnpm telegram:chat-id` → `TELEGRAM_CHAT_ID`.
3. `pnpm notify:run --test` pošle zkušební zprávu.

Upozornění chodí pro poptávky se skóre ≥ `NOTIFY_THRESHOLD` (finální skóre, dokud neexistuje
tak triáž), atraktivitou „dobrá“ či „vysoká“ a rizikem jiným než „high“ – každá max. jednou.
Triáž dává silným poptávkám typicky 85–92 bodů; dokud není hotový Full Judge (fáze 2b),
s výchozím prahem 95 upozornění téměř nechodí – pro triáž je rozumný práh 85.

## Deploy checklist

- [ ] `pnpm build` bez warningů, CI zelené
- [ ] RLS zapnuté na všech tabulkách (`pnpm test:db`), Supabase advisors bez varování
- [ ] Nepřihlášený uživatel: každá stránka přesměruje na `/login`, API vrací 401
- [ ] Magic link dorazí a přihlásí jen vlastníka
- [ ] Workflow `radar.yml` proběhl (záznam v tabulce `runs`, trigger `cron`)
- [ ] `pnpm notify:run --test` – zpráva dorazila na Telegram
- [ ] `backup.yml` spuštěný ručně – v bucketu `backups` je složka s dnešním datem
- [ ] „Spustit teď“ ve Vercelu spustí workflow
