import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { SourceAdapter } from "../../types";

/**
 * Mock zdroj pro vývoj a testy: vymyšlené poptávky ve stylu Webtrhu (CZ, CZK)
 * a Upworku (EN, USD). Data jsou v packages/sources/mock/jobs.json.
 */

const MOCK_FILE = new URL("../../../mock/jobs.json", import.meta.url);

export const MockJobSchema = z.object({
  id: z.string().min(1),
  portal: z.enum(["webtrh", "upwork"]),
  title: z.string(),
  description: z.string(),
  budget: z.object({
    min: z.number().nullable(),
    max: z.number().nullable(),
    currency: z.string().nullable(),
    type: z.enum(["fixed", "hourly", "unknown"]),
  }),
  language: z.string(),
  /** Stáří relativně k času běhu, aby data nikdy „nezestárla“. */
  postedHoursAgo: z.number().nonnegative(),
  bids: z.number().int().nullable(),
  client: z
    .object({
      name: z.string(),
      country: z.string().nullable(),
      paymentVerified: z.boolean().nullable(),
      rating: z.number().nullable(),
    })
    .optional(),
});
export type MockJob = z.infer<typeof MockJobSchema>;

export async function loadMockJobs(): Promise<MockJob[]> {
  const text = await readFile(MOCK_FILE, "utf8");
  return z.array(MockJobSchema).parse(JSON.parse(text));
}

const HOUR_MS = 60 * 60 * 1000;

export const mockAdapter: SourceAdapter<MockJob> = {
  type: "mock",

  async fetch(ctx) {
    const items = await loadMockJobs();
    ctx.logger.debug({ source: ctx.source.slug, count: items.length }, "Mock data načtena");
    return { items };
  },

  normalize(raw, { now }) {
    return {
      externalId: raw.id,
      url: `https://example.com/mock/${raw.portal}/${raw.id}`,
      title: raw.title,
      description: raw.description,
      budgetMin: raw.budget.min,
      budgetMax: raw.budget.max,
      currency: raw.budget.currency,
      budgetType: raw.budget.type,
      language: raw.language,
      postedAt: new Date(now.getTime() - raw.postedHoursAgo * HOUR_MS).toISOString(),
      bidsCount: raw.bids,
      raw: { portal: raw.portal, client: raw.client ?? null },
    };
  },
};
