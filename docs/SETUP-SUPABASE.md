# Supabase projekt (vývoj i produkce)

Lokální Supabase přes Docker na tomto počítači nejde spustit: Docker Desktop 4.57 padá na socketu
služby Model Runner v cestě s diakritikou. Vyvíjíme proto proti free cloud projektu.

## 1. Projekt – stav k 13. 12. 2026

| Položka        | Hodnota                                                   |
| -------------- | --------------------------------------------------------- |
| Název          | AI Gig Radar (organizace AI Gig Radar, plán Free)         |
| Project ref    | `jatbfmjrsyrourrelpjp`                                    |
| Region         | `eu-west-1` (Irsko)                                       |
| Postgres       | 17                                                        |
| Migrace        | `20261213142811_init` (aplikovaná přes Supabase konektor) |
| Advisor (sec)  | 0 nálezů                                                  |
| Advisor (perf) | jen „unused index“ (INFO) – databáze je zatím prázdná     |

Verze migrace v `supabase/migrations` odpovídá verzi v databázi, takže `pnpm db:push` po přidání
další migrace aplikuje jen tu novou.

## 2. Nastavení přihlášení (Authentication) – ručně v dashboardu

| Kde                               | Co nastavit                                                                                                     |
| --------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| Sign In / Providers → Email       | Email zapnutý; **Allow new users to sign up = vypnuto**                                                         |
| URL Configuration → Site URL      | `http://localhost:3000` (ve fázi 5 se změní na adresu z Vercelu)                                                |
| URL Configuration → Redirect URLs | `http://localhost:3000/auth/confirm`                                                                            |
| Emails → Magic Link               | odkaz v šabloně nahraďte tímto: `{{ .SiteURL }}/auth/confirm?token_hash={{ .TokenHash }}&type=email&next=/jobs` |

`/auth/confirm` přijme oba tvary odkazu:

- **s vlastní šablonou** (`token_hash`): odkaz funguje i na jiném zařízení (např. e-mail otevřený v mobilu),
- **s výchozí šablonou** (`{{ .ConfirmationURL }}` → `?code=`): odkaz funguje jen ve stejném
  prohlížeči, ve kterém jste o něj na `/login` požádali (PKCE code verifier je v cookie).

Při vývoji jde přihlašovací odkaz vydat i bez e-mailu (nepočítá se do limitu SMTP):

```powershell
pnpm auth:link
```

Skript vypíše do terminálu jednorázový odkaz pro `OWNER_EMAIL`. Funguje jen s lokální
`APP_BASE_URL` a potřebuje `SUPABASE_SERVICE_ROLE_KEY`.

Vestavěné SMTP Supabase posílá e-maily jen na adresy členů týmu projektu a jen několik za hodinu.
`OWNER_EMAIL` proto musí být stejný e-mail, jakým jste přihlášení na supabase.com.

## 3. Klíče v `.env.local`

`.env.local` v kořeni repa vzniká z `.env.example`. URL a publishable klíč jsou už vyplněné, doplnit
je potřeba jen tajné a osobní hodnoty:

| Proměnná                               | Kde ji najdete                                                   | Stav        |
| -------------------------------------- | ---------------------------------------------------------------- | ----------- |
| `NEXT_PUBLIC_SUPABASE_URL`             | Project Settings → Data API → Project URL                        | vyplněno    |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | Project Settings → API Keys → Publishable key                    | vyplněno    |
| `SUPABASE_SERVICE_ROLE_KEY`            | Project Settings → API Keys → Secret keys (vytvořit, pokud není) | **doplnit** |
| `OWNER_EMAIL`                          | váš e-mail (viz výše)                                            | **doplnit** |
| `SUPABASE_DB_URL`                      | tlačítko **Connect** → Session pooler → URI (doplnit heslo)      | volitelné   |

`SUPABASE_DB_URL` potřebují jen příkazy `pnpm db:push` a `pnpm db:types`. Migrace a typy jde
aplikovat i přes Supabase konektor v Claude Code.

## 4. Migrace, typy a seed

Náhled, co by se aplikovalo (nic nemění):

```powershell
pnpm db:push --dry-run
```

Aplikace nových migrací. Supabase CLI u vzdálené databáze vyžaduje potvrzení přes `--yes`:

```powershell
pnpm db:push --yes
```

```powershell
pnpm db:types
```

```powershell
pnpm db:seed
```

- `db:push` aplikuje migrace ze `supabase/migrations`, které v databázi ještě nejsou.
- `db:types` přepíše `packages/core/src/db/database.types.ts` typy vygenerovanými z databáze.
- `db:seed` založí vlastníka, zdroje `mock` a `manual` a výchozí profil. Spustit ho jde opakovaně.

## 5. Ověření

```powershell
pnpm radar:run --source=mock --no-ai
```

```powershell
pnpm test:db
```

`test:db` ověřuje RLS, trigger historie stavů a upsert proti cloud databázi. Založí si dočasné
uživatele `*@gig-radar.test` a testovací zdroj `test-db-*` a na konci je smaže.

## 6. GitHub Actions (DB testy v CI)

V repozitáři na GitHubu: Settings → Secrets and variables → Actions → New repository secret.

| Secret                                 | Hodnota                    |
| -------------------------------------- | -------------------------- |
| `NEXT_PUBLIC_SUPABASE_URL`             | stejná jako v `.env.local` |
| `NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY` | stejná jako v `.env.local` |
| `SUPABASE_SERVICE_ROLE_KEY`            | stejná jako v `.env.local` |

Bez těchto secrets se v CI job `db-tests` přeskočí a ostatní kontroly běží normálně.
