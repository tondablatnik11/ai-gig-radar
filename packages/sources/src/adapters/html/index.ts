import { z } from "zod";
import { PoliteHttpClient, type HttpResponse } from "../../http";
import type { FetchContext, SourceAdapter } from "../../types";
import {
  parseRelativeCzech,
  parseWebtrhBudget,
  parseWebtrhDetail,
  parseWebtrhListing,
  WEBTRH_ORIGIN,
  type WebtrhDetail,
  type WebtrhListItem,
} from "./webtrh";

// ---------------------------------------------------------------------------------------
// Adaptér veřejných HTML výpisů (typ zdroje "html"). Konkrétní web určuje config.parser.
// Šetrnost: listPages stránek výpisu za běh (výchozí 1), detail jen u poptávek, které jsme ještě neviděli
// (seznam viděných je v http_cache zdroje), max. maxDetails detailů za běh.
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
}

export function createHtmlAdapter(deps: HtmlAdapterDeps = {}): SourceAdapter<HtmlRaw> {
  const createClient =
    deps.createClient ?? ((minDelayMs: number) => new PoliteHttpClient({ minDelayMs }));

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

      const listing: HttpResponse = await http.get(config.listUrl, { etag, lastModified });
      if (listing.notModified) return { items: [], notModified: true };

      const list = parseWebtrhListing(listing.text);
      if (list.length === 0) {
        // Prázdný výpis = nejspíš změna HTML struktury – ať to běh zahlásí, ne tiše přejde
        throw new Error("Výpis neobsahuje žádné poptávky – změnila se struktura stránky?");
      }
      for (let page = 2; page <= config.listPages; page += 1) {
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
      const items: WebtrhRaw[] = [];
      const fetchedSlugs: string[] = [];
      for (const item of fresh.slice(0, config.maxDetails)) {
        try {
          const detail = await http.get(item.url);
          items.push({
            id: item.slug,
            parser: "webtrh",
            listing: item,
            detail: parseWebtrhDetail(detail.text),
          });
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
      ctx.logger.info(
        {
          listed: list.length,
          fresh: fresh.length,
          details: items.length,
        },
        "HTML výpis zpracován",
      );
      return {
        items,
        httpCache: {
          etag: listing.etag,
          lastModified: listing.lastModified,
          // Slugy, jejichž detail už máme – příští běh je znovu nestahuje
          seen: [...fetchedSlugs, ...seen].slice(0, SEEN_LIMIT),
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
        },
      };
    },
  };
}

export const htmlAdapter = createHtmlAdapter();
