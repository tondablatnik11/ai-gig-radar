# Zdroje poptávek – podklad pro fázi 4

Roztřídění 33 portálů (13. 12. 2026). Pravidlo pro všechny zdroje: žádné obcházení
anti-bot ochran (CAPTCHA, fingerprinting, rotace proxy), žádné cizí účty. Jen RSS,
oficiální API, veřejné HTML v souladu s `robots.txt` a ToS, e-mail nebo bookmarklet.
Před implementací každého adaptéru ve fázi 4 ověřit aktuální ToS a `robots.txt`.

## Priorita A – přímé adaptéry (RSS / API / veřejné HTML)

| Zdroj                    | Kanál                           | Poznámka                                                         |
| ------------------------ | ------------------------------- | ---------------------------------------------------------------- |
| reddit.com/r/forhire     | RSS `/r/forhire/new/.rss`       | filtr `[Hiring]`; ověřit, zda Reddit neblokuje IP GitHub Actions |
| reddit.com/r/slavelabour | RSS `/r/slavelabour/new/.rss`   | filtr `[Hiring]` / `[TASK]`                                      |
| webtrh.cz                | veřejné HTML                    | CZ, rozpočty v CZK; 1 request / 2–5 s, ETag cache                |
| useme.com                | veřejné HTML                    | CZ/PL tržiště poptávek                                           |
| freelancer.com           | oficiální OAuth API             | vyžaduje registraci aplikace                                     |
| opire.dev                | bounties (veřejné API / GitHub) | open-source bounty                                               |
| algora.io                | bounties (GitHub API)           | open-source bounty                                               |
| issuehunt.io             | bounties (GitHub API)           | open-source bounty                                               |

## Ověření kanálů (fáze 4, 13. 12. 2026)

| Zdroj          | Stav           | Zjištění                                                                                                                   |
| -------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------- |
| webtrh.cz      | **zapojeno**   | `robots.txt` zakazuje jen `/wp-admin/`; RSS i WP REST API jsou vypnuté → adaptér `html` (parser `webtrh`) nad `/poptavky/` |
| reddit.com     | **nezapojeno** | `robots.txt`: `User-agent: * / Disallow: /`; `/r/forhire/new/.rss` vrací 404, druhý feed 429 → v souladu s pravidly nelze  |
| useme.com      | **vyřazeno**   | podmínky užívání (14. 12. 2026) výslovně zakazují crawlery, scrapery a automatické stahování dat                           |
| freelancer.com | **zapojeno**   | veřejné endpointy `/api/projects/0.1/projects/active/` fungují bez OAuth (čtení); `robots.txt` `/api` nezakazuje           |
| himalayas.app  | **zapojeno**   | veřejné JSON API `/jobs/api`; bereme jen `employmentType = Contractor`                                                     |
| algora.io      | **zapojeno**   | přes GitHub Search API (issues s odkazem na algora.io a slovem bounty); vlastní web neodpovídal                            |
| remotive.com   | **nezapojeno** | API existuje, ale `robots.txt` zakazuje `/api/*` → v souladu s pravidly nelze                                              |
| remoteok.com   | **nezapojeno** | API bez rozlišení contract/freelance, jen plné úvazky                                                                      |
| opire.dev      | čeká           | `robots.txt` povoluje vše; veřejné API zatím nenalezeno                                                                    |

**Šetrnost webtrh adaptéru:** identifikovatelný User-Agent, `robots.txt` se kontroluje před každým požadavkem
(respektuje i `crawl-delay`), min. 3 s mezi požadavky na doménu, 1 stránka výpisu za běh, detail jen u
dosud neviděných poptávek (max. 15 za běh, seznam viděných v `sources.http_cache.seen`), podmíněné
požadavky ETag/Last-Modified, při 429/5xx nejvýš 2 opakování podle `Retry-After`, 403 se nikdy neobchází.
Běžný hodinový běh = 2 požadavky (robots + výpis) + detaily nových poptávek.

**Adaptér `api` (14. 12. 2026):** typ zdroje `api`, portál určuje `config.provider`
(`freelancer` | `himalayas` | `algora`). Freelancer: jeden dotaz na každý výraz z `config.queries`
(dovednosti profilu), 30 výsledků, min. 3 s mezi dotazy. Společně pro všechny: poptávky starší než
`maxAgeHours` se přeskočí, za běh nejvýš `maxNew` nových (nejnovější napřed, zbytek příště),
viděná ID v `sources.http_cache.seen`, `minIntervalHours` zředí dotazy u portálů, které o to žádají.
Webtrh nově prochází 2 stránky výpisu (`listPages`).

**Další HTML portály (14. 12. 2026):** adaptér `html` má kromě `webtrh` parsery `epoptavka` a
`peopleperhour`; výpisy určuje `config.listUrls`, stránkování `?page=N` (`listPages`).

| Zdroj         | Stav           | Zjištění                                                                                                                    |
| ------------- | -------------- | --------------------------------------------------------------------------------------------------------------------------- |
| webtrh.cz     | **rozšířeno**  | celý výpis (~8 stránek, ~110 poptávek); detail jen u poptávek do `maxAgeDays` (21), 25 za běh, zbytek (`backlog`) příště    |
| ePoptávka     | **zapojeno**   | `robots.txt` povoluje vše, podmínky stahování nezakazují; výpis kategorií + detail s JSON-LD `Demand` (celý popis)          |
| PeoplePerHour | **zapojeno**   | `robots.txt` povoluje kategorie i `?page=`, podmínky scraping nezmiňují; stránka obsahuje JSON všech projektů včetně popisu |
| Upwork        | **nezapojeno** | `robots.txt` zakazuje `/jobs/`, RSS zrušené → jen e-mailové alerty / bookmarklet                                            |
| Freelance.cz  | **nezapojeno** | Angular aplikace, projekty jen přes neveřejné API s tokenem; sitemap projekty neobsahuje                                    |
| Poptávky.cz   | **nezapojeno** | popis poptávky jen pro registrované dodavatele; data se překrývají s veřejnými zakázkami na webtrhu                         |
| Guru.com      | **nezapojeno** | `robots.txt`: `Disallow: /`                                                                                                 |

Pro portály bez legitimního strojového kanálu je **bookmarklet** na stránce `/import`.

## Priorita B – jen přes e-mailový adaptér

Dedikovaná schránka pro job alerty, parsování notifikačních e-mailů. Žádný scraping webu.

| Zdroj             | Poznámka                            |
| ----------------- | ----------------------------------- |
| upwork.com        | RSS zrušeno – jen job alert e-maily |
| peopleperhour.com | e-mailové alerty                    |
| freelance.cz      | e-mailové alerty                    |
| epoptavka.cz      | e-mailové alerty                    |
| poptavky.cz       | e-mailové alerty                    |

## Odloženo na později

Hodně full-time šumu, vyžadují tvrdý pre-filtr na `contract` / `freelance`:

startupjobs.cz, startup.jobs, remoteok.com, remotive.com, himalayas.app,
weworkremotely.com, tugedr.eu, workana.com, replit.com/bounties

## Vyřazeno z radaru (neřešit)

| Důvod                               | Portály                                                                  |
| ----------------------------------- | ------------------------------------------------------------------------ |
| Obrácená tržiště bez burzy poptávek | fiverr.com, stovkomat.cz, jaspravim.sk                                   |
| Uzavřené sítě / live mentoring      | codeable.io, malt.com, codementor.io                                     |
| Bug bounty (jiný obchodní model)    | hackerone.com, bugcrowd.com, intigriti.com, immunefi.com, bountyhunte.rs |
