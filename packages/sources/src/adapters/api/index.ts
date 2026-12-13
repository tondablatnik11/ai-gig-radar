import { z } from "zod";
import { PoliteHttpClient } from "../../http";
import type { FetchContext, SourceAdapter } from "../../types";
import {
  parseFreelancerProjects,
  parseGithubBounties,
  parseHimalayasJobs,
  type ApiJob,
} from "./providers";

// ---------------------------------------------------------------------------------------
// Adaptér veřejných API (typ zdroje "api"). Konkrétní portál určuje config.provider.
// Šetrnost: minimální odstup mezi požadavky na doménu, robots.txt, u portálů, které
// o to žádají, minimální interval mezi běhy (minIntervalHours).
// Nové položky se omezují na maxNew za běh, aby AI triáž nezahltily denní kvóty.
// ---------------------------------------------------------------------------------------

export const API_PROVIDERS = ["freelancer", "himalayas", "algora"] as const;

export const ApiSourceConfigSchema = z.object({
  provider: z.enum(API_PROVIDERS),
  /** Freelancer: hledané výrazy (jeden požadavek na výraz). */
  queries: z.array(z.string().min(2).max(80)).max(12).default([]),
  /** Himalayas: typy úvazku, které bereme. */
  employmentTypes: z.array(z.string()).default(["Contractor"]),
  /** Starší poptávky ignorujeme (hodiny od zveřejnění). */
  maxAgeHours: z
    .number()
    .int()
    .min(1)
    .max(24 * 30)
    .default(72),
  maxNew: z.number().int().min(1).max(100).default(20),
  minIntervalHours: z.number().min(0).max(24).default(0),
  minDelayMs: z.number().int().min(1000).default(3000),
});
export type ApiSourceConfig = z.infer<typeof ApiSourceConfigSchema>;

const SEEN_LIMIT = 1000;

export interface ApiAdapterDeps {
  createClient?: (minDelayMs: number) => Pick<PoliteHttpClient, "get">;
}

type Http = Pick<PoliteHttpClient, "get">;

async function getJson(http: Http, url: string): Promise<unknown> {
  const response = await http.get(url, { accept: "application/json" });
  return JSON.parse(response.text) as unknown;
}

/** Stáhne a rozparsuje položky daného portálu (bez filtru stáří a viděných). */
export async function fetchProviderJobs(
  http: Http,
  config: ApiSourceConfig,
  logger: FetchContext["logger"],
): Promise<ApiJob[]> {
  switch (config.provider) {
    case "freelancer": {
      const queries = config.queries.length > 0 ? config.queries : ["AI"];
      const all: ApiJob[] = [];
      for (const query of queries) {
        const params = new URLSearchParams({
          query,
          limit: "30",
          full_description: "true",
          job_details: "true",
          compact: "true",
        });
        try {
          const json = await getJson(
            http,
            `https://www.freelancer.com/api/projects/0.1/projects/active/?${params.toString()}`,
          );
          all.push(...parseFreelancerProjects(json));
        } catch (error) {
          logger.warn(
            { query, err: error instanceof Error ? error.message : String(error) },
            "Dotaz na Freelancer API selhal",
          );
        }
      }
      return all;
    }
    case "himalayas":
      return parseHimalayasJobs(
        await getJson(http, "https://himalayas.app/jobs/api?limit=20"),
        config.employmentTypes,
      );
    case "algora": {
      // Hledání podle labelu „💎 Bounty“ GitHub neindexuje spolehlivě – Algora odkazuje v textu issue
      const q = encodeURIComponent('"algora.io" bounty in:body is:open is:issue');
      return parseGithubBounties(
        await getJson(
          http,
          `https://api.github.com/search/issues?q=${q}&sort=created&order=desc&per_page=30`,
        ),
      );
    }
  }
}

export function createApiAdapter(deps: ApiAdapterDeps = {}): SourceAdapter<ApiJob> {
  const createClient =
    deps.createClient ?? ((minDelayMs: number) => new PoliteHttpClient({ minDelayMs }));

  return {
    type: "api",

    async fetch(ctx: FetchContext) {
      const config = ApiSourceConfigSchema.parse(ctx.source.config);
      const cache = ctx.source.httpCache;
      const seen = Array.isArray(cache.seen)
        ? cache.seen.filter((item): item is string => typeof item === "string")
        : [];
      const lastFetchedAt = typeof cache.lastFetchedAt === "string" ? cache.lastFetchedAt : null;

      if (lastFetchedAt && config.minIntervalHours > 0) {
        const hours = (ctx.now.getTime() - new Date(lastFetchedAt).getTime()) / 3_600_000;
        if (hours < config.minIntervalHours) {
          ctx.logger.info(
            { hours: Math.round(hours * 10) / 10 },
            "Portál žádá řidší dotazy – přeskakuji",
          );
          return { items: [], notModified: true };
        }
      }

      const http = createClient(config.minDelayMs);
      const all = await fetchProviderJobs(http, config, ctx.logger);
      const minPosted = ctx.now.getTime() - config.maxAgeHours * 3_600_000;
      const seenSet = new Set(seen);
      const unique = new Map<string, ApiJob>();
      for (const job of all) {
        if (seenSet.has(job.externalId) || unique.has(job.externalId)) continue;
        if (job.postedAt && new Date(job.postedAt).getTime() < minPosted) continue;
        unique.set(job.externalId, job);
      }
      // Nejnovější napřed; zbytek nad limit zkusí další běh (neoznačí se jako viděný)
      const fresh = [...unique.values()]
        .sort((a, b) => (b.postedAt ?? "").localeCompare(a.postedAt ?? ""))
        .slice(0, config.maxNew);

      ctx.logger.info(
        { provider: config.provider, received: all.length, fresh: fresh.length },
        "API zdroj zpracován",
      );
      return {
        items: fresh,
        httpCache: {
          lastFetchedAt: ctx.now.toISOString(),
          seen: [...fresh.map((job) => job.externalId), ...seen].slice(0, SEEN_LIMIT),
        },
      };
    },

    normalize(raw) {
      return raw;
    },
  };
}

export const apiAdapter = createApiAdapter();
