import { z } from "zod";
import { PoliteHttpClient, type HttpResponse } from "../../http";
import type { FetchContext, FetchResult, SourceAdapter } from "../../types";
import type { ApiJob } from "../api/providers";
import { PORTAL_PARSERS, PORTAL_SITES, type PortalParser, type PortalSite } from "./portals";
import {
  parseRelativeCzech,
  parseWebtrhBudget,
  parseWebtrhDetail,
  parseWebtrhListing,
  WEBTRH_ORIGIN,
  webtrhDetailUrl,
  type WebtrhDetail,
  type WebtrhListItem,
} from "./webtrh";

// ---------------------------------------------------------------------------------------
// Adaptér veřejných HTML výpisů (typ zdroje "html"). Konkrétní web určuje config.parser.
// Šetrnost: listPages stránek výpisu za běh, detail jen u poptávek, které jsme ještě neviděli
// (seznam viděných je v http_cache zdroje), max. maxDetails detailů za běh. Poptávky starší
// než maxAgeDays se podle data ve výpisu vůbec nestahují. Co se nevejde, doběhne příště.
// Premium: s proměnnou WEBTRH_COOKIE (cookie přihlášeného účtu uživatele, GitHub secret) se
// detaily stahují přihlášeně a zamčené poptávky (http_cache.locked) se stáhnou znovu.
// Cookie jde jen na webtrh.cz a jen na detail poptávky; nikdy se neloguje.
// ---------------------------------------------------------------------------------------

export const HTML_PARSERS = ["webtrh", ...PORTAL_PARSERS] as const;

export const HtmlSourceConfigSchema = z.object({
  parser: z.enum(HTML_PARSERS),
  /** webtrh: adresa výpisu. */
  listUrl: z.url().optional(),
  /** Ostatní portály: adresy výpisů (kategorií); výchozí podle parseru. */
  listUrls: z.array(z.url()).min(1).max(10).optional(),
  /** Kolik stránek každého výpisu projít. */
  listPages: z.number().int().min(1).max(10).default(1),
  maxDetails: z.number().int().min(0).max(50).default(15),
  /** Max. nových poptávek za běh u portálů, které detail nepotřebují. */
  maxNew: z.number().int().min(1).max(100).default(40),
  maxAgeDays: z.number().int().min(1).max(90).default(21),
  minDelayMs: z.number().int().min(1000).default(3000),
});

type HtmlSourceConfig = z.infer<typeof HtmlSourceConfigSchema>;

const SEEN_LIMIT = 800;
const LOCKED_LIMIT = 200;
/** Kolik dříve zamčených poptávek zkusit znovu za běh (navíc k novým). */
const LOCKED_RETRY_PER_RUN = 10;
const DAY_MS = 86_400_000;

/** Stav přihlášení k Premium (pro stránku Zdroje). */
export type WebtrhPremiumState = "off" | "ok" | "expired";

export interface WebtrhRaw {
  id: string;
  parser: "webtrh";
  listing: WebtrhListItem;
  detail: WebtrhDetail | null;
}

export interface PortalRaw {
  id: string;
  parser: PortalParser;
  job: ApiJob;
}

export type HtmlRaw = WebtrhRaw | PortalRaw;

type Http = Pick<PoliteHttpClient, "get">;

/** Klient lze v testech podstrčit. */
export interface HtmlAdapterDeps {
  createClient?: (minDelayMs: number) => Http;
  /** Cookie přihlášení na webtrh (výchozí z env WEBTRH_COOKIE). */
  getCookie?: () => string | null;
}

/** Hodnota hlavičky Cookie z env; odmítne zalomení řádků (vložení dalších hlaviček). */
export function readWebtrhCookie(env: NodeJS.ProcessEnv = process.env): string | null {
  const value = env.WEBTRH_COOKIE?.trim();
  if (!value || /[\r\n]/.test(value)) return null;
  return value.replace(/^cookie:\s*/i, "");
}

function stringList(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string")
    : [];
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/** Je poptávka podle data starší než limit? Neznámé datum = ne (rozhodne pre-filtr). */
function isTooOld(postedAt: string | null, now: Date, maxAgeDays: number): boolean {
  const time = postedAt ? Date.parse(postedAt) : Number.NaN;
  return Number.isFinite(time) && now.getTime() - time > maxAgeDays * DAY_MS;
}

// --- webtrh ---------------------------------------------------------------------------

async function fetchWebtrh(
  ctx: FetchContext,
  config: HtmlSourceConfig,
  http: Http,
  cookieFor: (listUrl: string) => string | null,
): Promise<FetchResult<HtmlRaw>> {
  const listUrl = config.listUrl ?? `${WEBTRH_ORIGIN}/poptavky/`;
  const cache = ctx.source.httpCache;
  const etag = typeof cache.etag === "string" ? cache.etag : null;
  const lastModified = typeof cache.lastModified === "string" ? cache.lastModified : null;
  const seen = stringList(cache.seen);
  const lockedBefore = stringList(cache.locked);
  const backlogBefore = typeof cache.backlog === "number" ? cache.backlog : 0;
  const cookie = cookieFor(listUrl);

  // Zbyly nestažené poptávky z minula → výpis stáhnout celý i bez změny první stránky
  const listing: HttpResponse = await http.get(
    listUrl,
    backlogBefore > 0 ? {} : { etag, lastModified },
  );
  const retryLocked = cookie !== null && lockedBefore.length > 0;
  if (listing.notModified && !retryLocked) return { items: [], notModified: true };

  const list = listing.notModified ? [] : parseWebtrhListing(listing.text);
  if (list.length === 0 && !listing.notModified) {
    // Prázdný výpis = nejspíš změna HTML struktury – ať to běh zahlásí, ne tiše přejde
    throw new Error("Výpis neobsahuje žádné poptávky – změnila se struktura stránky?");
  }
  for (let page = 2; page <= (listing.notModified ? 1 : config.listPages); page += 1) {
    try {
      const next = await http.get(`${listUrl.replace(/\/?$/, "/")}strana/${page}/`);
      const items = parseWebtrhListing(next.text);
      const known = new Set(list.map((item) => item.slug));
      list.push(...items.filter((item) => !known.has(item.slug)));
      // Stránka bez poptávek = konec výpisu
      if (items.length === 0) break;
    } catch (error) {
      ctx.logger.warn(
        { page, err: errorMessage(error) },
        "Další stránku výpisu se nepodařilo stáhnout",
      );
      break;
    }
  }
  const seenSet = new Set(seen);
  const fresh = list.filter(
    (item) =>
      !seenSet.has(item.slug) &&
      !isTooOld(parseRelativeCzech(item.createdText, ctx.now), ctx.now, config.maxAgeDays),
  );
  const toFetch = fresh.slice(0, config.maxDetails);
  // S cookie navíc znovu stáhnout dříve zamčené poptávky (nejnovější napřed)
  const freshSlugs = new Set(fresh.map((item) => item.slug));
  const listed = new Map(list.map((item) => [item.slug, item]));
  const retries: WebtrhListItem[] = retryLocked
    ? lockedBefore
        .filter((slug) => !freshSlugs.has(slug))
        .slice(0, LOCKED_RETRY_PER_RUN)
        .map(
          (slug) =>
            listed.get(slug) ?? {
              slug,
              url: webtrhDetailUrl(slug),
              title: slug.replace(/-/g, " "),
              budgetText: null,
              category: null,
              createdText: null,
            },
        )
    : [];

  const items: WebtrhRaw[] = [];
  const fetchedSlugs: string[] = [];
  const nowLocked: string[] = [];
  const unlocked: string[] = [];
  for (const item of [...toFetch, ...retries]) {
    try {
      const response = await http.get(item.url, { cookie });
      const detail = parseWebtrhDetail(response.text);
      if (detail.locked) nowLocked.push(item.slug);
      else if (lockedBefore.includes(item.slug)) unlocked.push(item.slug);
      // Opakovaný pokus, který je pořád zamčený, nic nového nepřináší
      if (!(detail.locked && lockedBefore.includes(item.slug))) {
        items.push({ id: item.slug, parser: "webtrh", listing: item, detail });
      }
      fetchedSlugs.push(item.slug);
    } catch (error) {
      // Detail se nepovedl – zkusí se příště (slug se neoznačí jako viděný)
      ctx.logger.warn(
        { slug: item.slug, err: errorMessage(error) },
        "Detail poptávky se nepodařilo stáhnout",
      );
    }
  }

  // Cookie je nastavená, ale stránky jsou pořád zamčené → vypršelo přihlášení
  const premium: WebtrhPremiumState =
    cookie === null ? "off" : nowLocked.length > 0 && unlocked.length === 0 ? "expired" : "ok";
  if (premium === "expired") {
    ctx.logger.warn(
      { locked: nowLocked.length },
      "Cookie webtrhu nefunguje (vypršelo přihlášení?) – obnovte secret WEBTRH_COOKIE",
    );
  }
  const stillLocked = [
    ...nowLocked,
    ...lockedBefore.filter((slug) => !unlocked.includes(slug) && !nowLocked.includes(slug)),
  ].slice(0, LOCKED_LIMIT);
  const backlog = fresh.length - toFetch.length;

  ctx.logger.info(
    {
      listed: list.length,
      fresh: fresh.length,
      details: items.length,
      backlog,
      locked: stillLocked.length,
      unlocked: unlocked.length,
      premium,
    },
    "HTML výpis zpracován",
  );
  return {
    items,
    httpCache: {
      etag: listing.etag,
      lastModified: listing.lastModified,
      // Slugy, jejichž detail už máme – příští běh je znovu nestahuje
      seen: [...new Set([...fetchedSlugs, ...seen])].slice(0, SEEN_LIMIT),
      backlog,
      locked: stillLocked,
      premium,
      premiumCheckedAt: ctx.now.toISOString(),
    },
  };
}

// --- ostatní portály ------------------------------------------------------------------

async function fetchPortal(
  ctx: FetchContext,
  config: HtmlSourceConfig,
  http: Http,
  site: PortalSite,
): Promise<FetchResult<HtmlRaw>> {
  const seen = stringList(ctx.source.httpCache.seen);
  const listUrls = config.listUrls ?? site.defaultListUrls;

  const list: ReturnType<PortalSite["parseListing"]> = [];
  const known = new Set<string>();
  let pages = 0;
  let failed = 0;
  /** Popis poslední stažené stránky pro hlášení chyby (název, velikost). */
  let lastPage = "";
  for (const listUrl of listUrls) {
    for (let page = 1; page <= config.listPages; page += 1) {
      pages += 1;
      try {
        const response = await http.get(site.pageUrl(listUrl, page));
        const items = site.parseListing(response.text);
        const title = /<title[^>]*>([^<]{0,80})/i.exec(response.text)?.[1]?.trim() ?? "bez názvu";
        lastPage = `HTTP ${response.status}, ${response.text.length} B, „${title}“`;
        for (const item of items) {
          if (known.has(item.id)) continue;
          known.add(item.id);
          list.push(item);
        }
        if (items.length === 0) break;
      } catch (error) {
        failed += 1;
        ctx.logger.warn(
          { page, err: errorMessage(error) },
          "Stránku výpisu se nepodařilo stáhnout",
        );
        break;
      }
    }
  }
  if (list.length === 0) {
    throw new Error(
      failed === pages
        ? "Výpis poptávek se nepodařilo stáhnout"
        : `Výpis neobsahuje žádné poptávky (${lastPage}) – změnila se struktura stránky, nebo portál blokuje přístup?`,
    );
  }

  const seenSet = new Set(seen);
  const fresh = list
    .filter((item) => !seenSet.has(item.id) && !isTooOld(item.postedAt, ctx.now, config.maxAgeDays))
    .sort((a, b) => (Date.parse(b.postedAt ?? "") || 0) - (Date.parse(a.postedAt ?? "") || 0));

  const items: PortalRaw[] = [];
  const done: string[] = [];
  let details = 0;
  for (const item of fresh) {
    if (items.length >= config.maxNew) break;
    if (item.job) {
      items.push({ id: item.id, parser: site.parser, job: item.job });
      done.push(item.id);
      continue;
    }
    if (!site.parseDetail || details >= config.maxDetails) continue;
    details += 1;
    try {
      const response = await http.get(item.url);
      const job = site.parseDetail(response.text, item);
      if (job) items.push({ id: item.id, parser: site.parser, job });
      else ctx.logger.warn({ id: item.id }, "Detail poptávky nemá očekávaný obsah");
      done.push(item.id);
    } catch (error) {
      ctx.logger.warn(
        { id: item.id, err: errorMessage(error) },
        "Detail poptávky se nepodařilo stáhnout",
      );
    }
  }

  ctx.logger.info(
    {
      listed: list.length,
      fresh: fresh.length,
      details,
      new: items.length,
      backlog: fresh.length - done.length,
    },
    "HTML výpis zpracován",
  );
  return {
    items,
    httpCache: { seen: [...new Set([...done, ...seen])].slice(0, SEEN_LIMIT) },
  };
}

// --- adaptér --------------------------------------------------------------------------

export function createHtmlAdapter(deps: HtmlAdapterDeps = {}): SourceAdapter<HtmlRaw> {
  const createClient =
    deps.createClient ?? ((minDelayMs: number) => new PoliteHttpClient({ minDelayMs }));
  const getCookie = deps.getCookie ?? (() => readWebtrhCookie());

  return {
    type: "html",

    async fetch(ctx: FetchContext) {
      const config = HtmlSourceConfigSchema.parse(ctx.source.config);
      const http = createClient(config.minDelayMs);
      if (config.parser === "webtrh") {
        // Cookie jen pro výpis na webtrh.cz (jiný origin v configu ji nedostane)
        const cookieFor = (listUrl: string) =>
          new URL(listUrl).origin === WEBTRH_ORIGIN ? getCookie() : null;
        return fetchWebtrh(ctx, config, http, cookieFor);
      }
      return fetchPortal(ctx, config, http, PORTAL_SITES[config.parser]);
    },

    normalize(raw, { now }) {
      if (raw.parser !== "webtrh") return raw.job;
      const detail = raw.detail;
      const budget = parseWebtrhBudget(detail?.budgetText ?? raw.listing.budgetText);
      const category = [raw.listing.category, ...(detail?.subcategories ?? [])].filter(Boolean);
      return {
        externalId: detail?.postId ? `webtrh-${detail.postId}` : `webtrh-${raw.listing.slug}`,
        url: raw.listing.url,
        title: detail?.title ?? raw.listing.title,
        description: detail?.description ?? "",
        budgetMin: budget.min,
        budgetMax: budget.max,
        currency: budget.currency,
        budgetType: budget.type,
        language: "cs",
        postedAt: detail?.postedAt ?? parseRelativeCzech(raw.listing.createdText, now),
        bidsCount: detail?.interested ?? null,
        raw: {
          portal: "webtrh",
          slug: raw.listing.slug,
          budgetText: detail?.budgetText ?? raw.listing.budgetText,
          categories: [...new Set(category)],
          deadline: detail?.deadline ?? null,
          locked: detail?.locked ?? false,
        },
      };
    },
  };
}

export const htmlAdapter = createHtmlAdapter();
