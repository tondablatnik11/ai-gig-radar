import type { PageSpeedResult } from "@gig-radar/core/schemas";

/**
 * Google PageSpeed Insights API v5 – skóre Lighthouse pro mobilní zobrazení.
 * Klíč (PAGESPEED_API_KEY) je volitelný; bez něj platí nižší anonymní kvóta.
 * Chyba nebo vyčerpaná kvóta vrací null – audit pokračuje bez měření.
 */

const ENDPOINT = "https://pagespeedonline.googleapis.com/pagespeedonline/v5/runPagespeed";
const TIMEOUT_MS = 90_000;

function toScore(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value)) return null;
  // 0.755 → 76 (zaokrouhlení přes promile kvůli plovoucí čárce)
  return Math.round(Math.round(value * 1000) / 10);
}

export async function fetchPageSpeed(
  url: string,
  deps: { apiKey?: string | null; fetch?: typeof fetch } = {},
): Promise<PageSpeedResult | null> {
  const request = new URL(ENDPOINT);
  request.searchParams.set("url", url);
  request.searchParams.set("strategy", "MOBILE");
  for (const category of ["PERFORMANCE", "SEO", "ACCESSIBILITY"]) {
    request.searchParams.append("category", category);
  }
  if (deps.apiKey) request.searchParams.set("key", deps.apiKey);

  try {
    const response = await (deps.fetch ?? fetch)(request.toString(), {
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!response.ok) return null;
    const json = (await response.json()) as {
      lighthouseResult?: { categories?: Record<string, { score?: unknown } | undefined> };
    };
    const categories = json.lighthouseResult?.categories ?? {};
    const performance = toScore(categories.performance?.score);
    const seo = toScore(categories.seo?.score);
    const accessibility = toScore(categories.accessibility?.score);
    if (performance === null || seo === null || accessibility === null) return null;
    return { performance, seo, accessibility };
  } catch {
    return null;
  }
}
