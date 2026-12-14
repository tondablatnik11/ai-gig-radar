# Hledání klientů (prospekce místních podniků) – návrh

Stav: návrh ke schválení, 14. 12. 2026

## Záměr

Dnes radar jen čeká na poptávky z portálů. Nová funkce má sama hledat podniky, kterým by uživatel mohl vytvořit nebo zlepšit **web** nebo **sociální sítě**: obchody, restaurace, ubytování, služby. Postupuje po krajích ČR, první jsou **Karlovarský** a **Plzeňský**.

U každého podniku radar zjistí, jaký má web a sítě, a najde konkrétní slabiny. Pak napíše:

- co zlepšit,
- jak to udělat,
- co nabídnout a za kolik,
- zprávu, kterou podnik oslovit.

Uživatel podnik osloví sám a v aplikaci si vede, v jaké je fázi.

Seznam podniků má být co nejúplnější. Proto se kombinují dva zdroje (varianta 3, kterou zvolil uživatel):

- **OpenStreetMap** je zdarma a jde použít hned;
- **Google Places** doplní podniky, které v OSM chybí, a spolehlivě pozná, kdo web nemá. Zapojí se, jakmile uživatel založí API klíč.

## Cíle

- Seznam podniků po krajích s kategorií, adresou, webem, odkazy na sítě a kontaktem.
- U každého podniku s webem automatický audit webu s doloženými zjištěními.
- U podniků bez webu poznámka, že web nemají (u Googlu ověřeně, u OSM jako „nezjištěno“).
- AI hodnocení příležitosti 0–100 a k tomu:
  - seznam zlepšení (co, jak, priorita, pracnost),
  - doporučená nabídka s cenovým rozpětím podle sazeb z profilu,
  - zpráva k oslovení a krátký scénář telefonátu.
- Stránka **Klienti**:
  - postup po krajích,
  - filtry,
  - detail podniku,
  - kopírování zprávy,
  - stavy oslovení a poznámky.

## Mimo rozsah

- Aplikace nic sama neposílá (e-mail, formulář, SMS). Zákon 480/2004 Sb. § 7 zakazuje nevyžádaná obchodní sdělení e-mailem bez souhlasu. Zprávu proto posílá uživatel sám a sám také rozhoduje kanálem (telefon, osobně, kontaktní formulář, e-mail).
- Neprochází profily na Facebooku a Instagramu: podmínky to zakazují a sítě to blokují. Hodnotí se jen to, jestli a kam podnik na sítě odkazuje. Podrobné posouzení profilu dělá uživatel ručně podle odkazu.
- Nepoužívá placené databáze firem. Nestahuje Firmy.cz ani Google Maps jako web.
- Žádný CRM nad rámec stavů a poznámek (žádné připomínky ani kalendář).

## Čemu se vyhnout (i kdyby to technicky fungovalo)

- **Zjištění bez důkazu.** Každá výtka ve zprávě musí vycházet z naměřeného faktu z auditu, například „web nemá zobrazení pro mobil“. Model nesmí nic domýšlet. Zpráva s nepravdivou výtkou uživatele před podnikem shodí.
- **Šablonovité zprávy**, které působí jako hromadný spam. Zpráva musí být krátká, věcná a jmenovat konkrétní věc na webu podniku.
- **Řetězce a velké firmy** (Lidl, McDonald's, banky, pobočky sítí). Ty mají marketingová oddělení a nejsou to klienti pro freelancera, takže se vyřadí.
- **Nešetrné procházení** cizích webů: platí robots.txt, jeden požadavek na doménu a stránka webu stačí.

## Omezení

- **OSM / Overpass API:**
  - veřejné servery jsou přetížené (při průzkumu vracely 502), proto je potřeba záložní mirror (ověřen `overpass.private.coffee`) a dotazy po okresech, ne po celém kraji;
  - data jsou pod licencí ODbL, takže smějí být uložená a u dat musí být uvedeno „© přispěvatelé OpenStreetMap“;
  - pokrytí je neúplné: v Karlovarském kraji je asi 1 900 obchodů, gastronomie a ubytování, web má 617 z nich a odkaz na sítě 105.
- **Google Places API (New), Text Search:**
  - 1 dotaz vrátí až 20 podniků;
  - pole web, telefon a hodnocení patří do vyšší cenové úrovně, kde je měsíčně zdarma asi 1 000 dotazů ([ceník](https://developers.google.com/maps/billing-and-pricing/sku-details/places)); přesné zařazení polí ověřit v dokumentaci před stavbou;
  - je potřeba Google Cloud účet s platební kartou; účet zakládá uživatel, ne Claude, a nastaví denní kvótu tak, aby útrata zůstala nulová;
  - podmínky Googlu dovolují trvale ukládat jen `place_id`; ostatní data z Googlu se neukládají, nebo jen krátkodobě podle podmínek;
  - aplikace navíc sama hlídá měsíční strop dotazů (výchozí 900) v DB.
- **PageSpeed Insights API** je zdarma. S klíčem jsou vyšší limity, bez klíče funguje s nízkým limitem. Měří mobilní výkon, SEO a přístupnost.
- **LLM kvóty** jsou sdílené s triáží poptávek. Prospekce běží až po triáži a s vlastním limitem na běh.
- **Platí stávající pravidla projektu:**
  - GitHub Actions (veřejné repo);
  - Supabase s RLS přes `private.is_owner()`;
  - prompty v `packages/core/src/agents/<agent>/prompt.md` s verzí;
  - řetězce modelů v `config/agents.json`;
  - výstupy modelu validované Zodem;
  - logy bez obsahu a bez tajných hodnot;
  - celé soubory, české komentáře;
  - před commitem `typecheck`, `lint`, `test` a `build`.

## Možnosti (rozhodnuto)

1. **Jen OpenStreetMap.** Zdarma a hned, ale pokryje jen menší část podniků a nepozná spolehlivě podnik bez webu.
2. **Jen Google Places.** Nejúplnější, ale bez Google účtu s kartou neběží nic.
3. **Kombinace: OSM hned, Google jako doplnění (zvoleno).** Výsledky jsou hned. Po přidání klíče `GOOGLE_PLACES_API_KEY` Google doplní chybějící podniky a ověří ty bez webu, bez předělávání.

## Jak to bude fungovat

### Data (nová migrace)

- **`prospect_regions`**:
  - `code` (ISO 3166-2, např. `CZ-41`), `name`, `enabled`, `priority`;
  - stav sběru po okresech: `cursor jsonb`, `last_collected_at`;
  - souhrnná čísla se počítají dotazem.
  - Seed: všech 14 krajů, zapnuté Karlovarský (priorita 1) a Plzeňský (priorita 2).
- **`businesses`**:
  - identita: `osm_type` + `osm_id` (unikátní, nullable), `google_place_id` (unikátní, nullable);
  - údaje: `name`, `category` (normalizovaná, viz níže), `region_code`, `district`, `municipality`, `address` (jen z OSM), `lat` a `lon` (z OSM);
  - web a sítě: `website`, `website_source` (osm / google / web);
  - kontakt: `socials jsonb` (facebook, instagram, tiktok, youtube, linkedin), `phone` a `email` (z OSM nebo z webu podniku);
  - stav: `is_chain`, `status` (new / audited / lead / contacted / replied / won / not_interested / ignored), `next_audit_at`, `notes`, časové značky.
  - Jen veřejné firemní údaje, žádné osobní údaje majitelů.
- **`business_audits`**:
  - `business_id`, `kind` (website / no_website);
  - `checks jsonb` (seznam kontrol s `id`, výsledkem a hodnotou);
  - `pagespeed jsonb`;
  - `ai_output jsonb`, `opportunity_score`, `model`, `route`, `prompt_version`, `created_at`.
- RLS a policy stejně jako u ostatních tabulek. Indexy na FK, na `(region_code, status)` a na `opportunity_score desc`.

### Sběr (`pnpm prospects:collect`)

1. Pro zapnuté kraje podle priority: Overpass dotaz po okresech, mirror jako záloha.
2. Kategorie: obchody, gastro (restaurace, kavárny, bary, cukrárny), ubytování, krása a péče (kadeřnictví, kosmetika, masáže), řemesla a služby (autoservis, instalatér, truhlář…), zdraví (zubaři, fyzioterapie, veterina), sport a fitness, autoškoly, kanceláře (účetní, realitky, advokáti).
3. Řetězce se vyřadí podle OSM tagu `brand`/`brand:wikidata` a podle seznamu známých značek v configu.
4. Upsert podle `osm_type` + `osm_id`. Opakovaný sběr kraje jednou za 30 dní.
5. **Google** (jen s klíčem a pod měsíčním stropem):
   - Text Search „{kategorie} v {obec}“ pro obce kraje od největších;
   - shoda s OSM podle domény webu, nebo podle názvu a vzdálenosti do 150 m;
   - nové podniky se uloží jen s `place_id` a názvem;
   - údaje (web, telefon, adresa) se načtou čerstvě při auditu a uloží se jen naše odvozená zjištění: má web ano/ne, doména webu.
   - Doména webu je veřejný údaj z webu podniku samotného, ne obsah Googlu. Přesný výklad ověřit v podmínkách při stavbě.

### Audit webu (`pnpm prospects:audit`, deterministický kód, bez AI)

Stažení úvodní stránky šetrným HTTP klientem z `packages/sources` (robots.txt, odstup, timeout, max. 2 MB), případně ještě jedné stránky „kontakt“.

Kontroly. Každá má `id`, výsledek a naměřenou hodnotu, na kterou se AI může odvolat:

- **Dostupnost:**
  - web odpovídá;
  - HTTPS a přesměrování z HTTP;
  - doba odezvy.
- **Mobil:** `meta viewport`; PageSpeed mobilní skóre výkonu, SEO a přístupnosti.
- **Aktuálnost:**
  - rok v patičce (© 2015);
  - generátor a jeho verze (Webnode, Wix, WordPress);
  - zastaralé technologie (Flash, tabulkový layout, jQuery < 3);
  - poslední datum na webu.
- **Obsah pro zákazníka:**
  - otevírací doba;
  - telefon a e-mail na webu;
  - adresa nebo mapa;
  - online rezervace nebo objednávka (podle typu podniku);
  - ceník nebo menu.
- **Vyhledávače a sdílení:** `title`, `meta description`, Open Graph, strukturovaná data `LocalBusiness`.
- **Sítě:** odkazy na Facebook / Instagram z webu nebo OSM. Profily se neotvírají.

Podnik bez webu dostane audit `no_website` s jistotou „ověřeno Googlem“ / „podle OSM nezjištěno“.

### AI agent `prospect`

- **Vstup:**
  - údaje o podniku (název, kategorie, obec);
  - výsledky kontrol (jen fakta s `id`);
  - služby a sazby z profilu.
  - Obsah webu podniku jde do promptu jako data s ochranou proti prompt injection, stejně jako u poptávek.
- **Výstup (Zod schéma):**
  - `opportunity_score` 0–100 a `verdict` (strong / maybe / skip);
  - `findings[]` (text + `check_id` – bez platného `check_id` se zjištění zahodí v kódu);
  - `improvements[]` (co, jak, priorita, pracnost v hodinách);
  - `offer` (balíček + cenové rozpětí v Kč z hodinových sazeb profilu);
  - `message` (předmět + text, česky, vykání, do 120 slov, jedna až dvě konkrétní věci, žádné lži, žádné „jsem AI“);
  - `call_script` (3–5 bodů).
- Řetězec modelů v `config/agents.json` (agent `prospect`). Výsledek se uloží do `business_audits`, podnik se skóre ≥ 70 dostane status `lead`.

### Spouštění

- Nový workflow `prospects.yml`, cron každé 3 hodiny a `workflow_dispatch`:
  1. sběr (pokud je kraj na řadě);
  2. audit až 30 podniků (nejdřív podniky s webem, pak bez);
  3. AI až 30 podniků s časovým rozpočtem;
  4. Telegram upozornění na podniky se skóre ≥ 90 (jeden souhrn za běh, ne zpráva za každý podnik).
- Workflow sdílí `concurrency` skupinu s radarem, aby se nepřetahovaly o LLM kvóty.
- Nové volitelné secrets: `GOOGLE_PLACES_API_KEY`, `PAGESPEED_API_KEY`.

### UI

- Nová záložka **Klienti** (`/prospects`) v hlavní navigaci, za Poptávkami:
  - pás krajů: zapnout/vypnout, pořadí, čísla sebráno / prověřeno / leadů / osloveno;
  - filtry: kraj, okres, kategorie, stav, „bez webu“, minimální skóre;
  - karty podniků: název, kategorie, obec, skóre, hlavní nedostatek, stav.
- Detail `/prospects/[id]`:
  - hlavička se skóre, odkazy na web a sítě, kontakt;
  - kontroly webu jako seznam ✓ / ✗ s naměřenou hodnotou;
  - zlepšení (co / jak / priorita / pracnost);
  - nabídka s cenou;
  - zpráva s tlačítkem Kopírovat a odkazem `mailto:`, který otevře koncept ve vlastní poště uživatele (nic se neodešle samo);
  - scénář telefonátu;
  - výběr stavu, poznámky, tlačítko „Prověřit znovu“.
- Uvedení zdroje „© přispěvatelé OpenStreetMap“ (a u Googlu podle jeho podmínek).

### Etapy (každá s commitem a reportem s čísly)

1. Migrace, sběr z OSM pro dva kraje, stránka Klienti se seznamem.
2. Audit webu (kód + PageSpeed), detail podniku s kontrolami.
3. AI agent `prospect`, zlepšení, nabídka, zpráva, stavy oslovení, Telegram souhrn.
4. Google Places doplnění (až uživatel založí klíč).

## Rozhodnutí stavitele (Claude)

- Normalizované kategorie (cca 12 skupin) a mapování OSM tagů na ně.
- Seznam řetězců.
- Prahy skóre: lead ≥ 70, upozornění ≥ 90.
- Limity na běh: 30 auditů, 30 AI hodnocení, strop Google 900 dotazů za měsíc.
- Interval opakovaného auditu: 90 dní, u stavu `contacted` a dál se audit neopakuje.
- Algoritmus shody OSM ↔ Google.

## Rozhodnutí uživatele

- **Ceny nabídek: pevné balíčky (14. 12. 2026).** Profil dostane sekci „Balíčky služeb“, kde je u každého balíčku:
  - název (např. „Nový web“, „Redesign webu“, „Správa sociálních sítí“, „Online rezervace“);
  - popis;
  - cena od–do v Kč;
  - jednorázově / měsíčně;
  - k čemu se hodí (bez webu / zastaralý web / chybí sítě…).
    AI vybere jeden až dva balíčky, které sedí na zjištění, a cenu drží v jejich rozpětí. Vlastní cenu si nevymýšlí. Výchozí balíčky v seedu uživatel upraví v Profilu.
- **Podpis zprávy:** Profil dostane sekci „Kontakt a podpis“ (jméno, telefon, e-mail, odkaz na ukázky prací). Uživatel ji vyplní v aplikaci. Prázdná pole se do zprávy nevkládají a stránka Klienti upozorní, že podpis chybí.
