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
