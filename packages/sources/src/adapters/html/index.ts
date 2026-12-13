import { z } from "zod";
import { PoliteHttpClient, type HttpResponse } from "../../http";
import type { FetchContext, SourceAdapter } from "../../types";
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
// Šetrnost: listPages stránek výpisu za běh (výchozí 1), detail jen u poptávek, které jsme ještě neviděli
// (seznam viděných je v http_cache zdroje), max. maxDetails detailů za běh.
// Premium: s proměnnou WEBTRH_COOKIE (cookie přihlášeného účtu uživatele, GitHub secret) se
// detaily stahují přihlášeně a zamčené poptávky (http_cache.locked) se stáhnou znovu.
// Cookie jde jen na webtrh.cz a jen na detail poptávky; nikdy se neloguje.
// ---------------------------------------------------------------------------------------

export const HtmlSourceConfigSchema = z.object({
  parser: z.enum(["webtrh"]),
  listUrl: z.url().default(`${WEBTRH_ORIGIN}/poptavky/`),
  /** Kolik stránek výpisu projít (1. stránka podmíněně, další jen když se 1. změnila). */
  listPages: z.number().int().min(1).max(5).default(1),
  maxDetails: z.number().int().min(0).max(50).default(15),
  minDelayMs: z.number().int().min(1000).default(3000),
});

const SEEN_LIMIT = 500;
const LOCKED_LIMIT = 200;
/** Kolik dříve zamčených poptávek zkusit znovu za běh (navíc k novým). */
const LOCKED_RETRY_PER_RUN = 10;

/** Stav přihlášení k Premium (pro stránku Zdroje). */
export type WebtrhPremiumState = "off" | "ok" | "expired";

export interface WebtrhRaw {
  id: string;
  parser: "webtrh";
  listing: WebtrhListItem;
  detail: WebtrhDetail | null;
}

export type HtmlRaw = WebtrhRaw;

/** Klient lze v testech podstrčit. */
export interface HtmlAdapterDeps {
  createClient?: (minDelayMs: number) => Pick<PoliteHttpClient, "get">;
  /** Cookie přihlášení na webtrh (výchozí z env WEBTRH_COOKIE). */
  getCookie?: () => string | null;
}

/** Hodnota hlavičky Cookie z env; odmítne zalomení řádků (vložení dalších hlaviček). */
export function readWebtrhCookie(env: NodeJS.ProcessEnv = process.env): string | null {
  const value = env.WEBTRH_COOKIE?.trim();
  if (!value || /[\r\n]/.test(value)) return null;
  return value.replace(/^cookie:\s*/i, "");
}

export function createHtmlAdapter(deps: HtmlAdapterDeps = {}): SourceAdapter<HtmlRaw> {
  const createClient =
    deps.createClient ?? ((minDelayMs: number) => new PoliteHttpClient({ minDelayMs }));
  const getCookie = deps.getCookie ?? (() => readWebtrhCookie());

  return {
    type: "html",

    async fetch(ctx: FetchContext) {
      const config = HtmlSourceConfigSchema.parse(ctx.source.config);
      const http = createClient(config.minDelayMs);
      const cache = ctx.source.httpCache;
      const etag = typeof cache.etag === "string" ? cache.etag : null;
      const lastModified = typeof cache.lastModified === "string" ? cache.lastModified : null;
      const seen = Array.isArray(cache.seen)
        ? cache.seen.filter((item): item is string => typeof item === "string")
        : [];
      const lockedBefore = Array.isArray(cache.locked)
        ? cache.locked.filter((item): item is string => typeof item === "string")
        : [];
      const cookie = new URL(config.listUrl).origin === WEBTRH_ORIGIN ? getCookie() : null;

      const listing: HttpResponse = await http.get(config.listUrl, { etag, lastModified });
      const retryLocked = cookie !== null && lockedBefore.length > 0;
      if (listing.notModified && !retryLocked) return { items: [], notModified: true };

      const list = listing.notModified ? [] : parseWebtrhListing(listing.text);
      if (list.length === 0 && !listing.notModified) {
        // Prázdný výpis = nejspíš změna HTML struktury – ať to běh zahlásí, ne tiše přejde
        throw new Error("Výpis neobsahuje žádné poptávky – změnila se struktura stránky?");
      }
      for (let page = 2; page <= (listing.notModified ? 1 : config.listPages); page += 1) {
        try {
          const next = await http.get(`${config.listUrl.replace(/\/?$/, "/")}strana/${page}/`);
          const known = new Set(list.map((item) => item.slug));
          list.push(...parseWebtrhListing(next.text).filter((item) => !known.has(item.slug)));
        } catch (error) {
          ctx.logger.warn(
            { page, err: error instanceof Error ? error.message : String(error) },
            "Další stránku výpisu se nepodařilo stáhnout",
          );
        }
      }
      const seenSet = new Set(seen);
      const fresh = list.filter((item) => !seenSet.has(item.slug));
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
      for (const item of [...fresh.slice(0, config.maxDetails), ...retries]) {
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
            {
              slug: item.slug,
              err: error instanceof Error ? error.message : String(error),
            },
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

      ctx.logger.info(
        {
          listed: list.length,
          fresh: fresh.length,
          details: items.length,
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
          locked: stillLocked,
          premium,
          premiumCheckedAt: ctx.now.toISOString(),
        },
      };
    },

    normalize(raw, { now }) {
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
