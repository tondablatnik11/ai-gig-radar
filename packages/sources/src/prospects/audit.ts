import {
  SOCIAL_NETWORKS,
  type AuditCheck,
  type BusinessCategory,
  type CheckStatus,
  type PageSpeedResult,
  type SocialNetwork,
} from "@gig-radar/core/schemas";
import { HttpStatusError, RobotsDisallowedError, type HttpResponse } from "../http";
import { socialNetworkOf } from "./osm";

/**
 * Deterministický audit webu podniku (bez AI). Každá kontrola má `id`; AI pak smí svá
 * zjištění opřít jen o kontroly se stavem fail/warn – nic si nevymýšlí.
 */

const MAX_HTML_BYTES = 2_000_000;
const EXCERPT_CHARS = 3000;

/** Obory, kde má smysl online rezervace / objednávka. */
const BOOKING_CATEGORIES = new Set<BusinessCategory>([
  "food",
  "accommodation",
  "beauty",
  "health",
  "sport",
  "auto",
]);
/** Obory, kde chybějící rezervace je vážný nedostatek (jinak jen upozornění). */
const BOOKING_REQUIRED = new Set<BusinessCategory>(["accommodation", "beauty"]);

export interface AnalyzeContext {
  url: string;
  finalUrl: string;
  category: BusinessCategory;
  now: Date;
}

function decodeEntities(text: string): string {
  return text
    .replace(/&nbsp;/gi, " ")
    .replace(/&copy;/gi, "©")
    .replace(/&amp;/gi, "&")
    .replace(/&quot;/gi, '"')
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&ndash;/gi, "–");
}

/** Viditelný text stránky (bez skriptů, stylů a značek). */
function visibleText(html: string): string {
  return decodeEntities(
    html
      .replace(/<script[\s\S]*?<\/script>/gi, " ")
      .replace(/<style[\s\S]*?<\/style>/gi, " ")
      .replace(/<noscript[\s\S]*?<\/noscript>/gi, " ")
      .replace(/<!--[\s\S]*?-->/g, " ")
      .replace(/<[^>]+>/g, " "),
  )
    .replace(/\s+/g, " ")
    .trim();
}

export function extractExcerpt(html: string): string {
  return visibleText(html).slice(0, EXCERPT_CHARS);
}

/** Obsah meta značky podle name/property (pořadí atributů libovolné). */
function metaContent(html: string, key: string): string | null {
  for (const match of html.matchAll(/<meta\b[^>]*>/gi)) {
    const tag = match[0];
    const name = /(?:name|property)\s*=\s*["']([^"']+)["']/i.exec(tag)?.[1];
    if (name?.toLowerCase() !== key) continue;
    const content = /content\s*=\s*["']([^"']*)["']/i.exec(tag)?.[1];
    return content === undefined ? null : decodeEntities(content).trim();
  }
  return null;
}

function hrefs(html: string): string[] {
  return [...html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)].map((m) => m[1] ?? "");
}

function make(id: AuditCheck["id"], status: CheckStatus, value: string | null = null): AuditCheck {
  return { id, status, value };
}

function copyrightCheck(text: string, now: Date): AuditCheck {
  const year = now.getUTCFullYear();
  const years: number[] = [];
  for (const match of text.matchAll(/(?:©|\(c\)|copyright)([^©]{0,40})/gi)) {
    for (const found of (match[1] ?? "").matchAll(/\b(19[9]\d|20\d{2})\b/g)) {
      const value = Number(found[1]);
      if (value <= year) years.push(value);
    }
  }
  if (years.length === 0) return make("copyright_year", "na");
  const latest = Math.max(...years);
  const status: CheckStatus = latest >= year - 1 ? "pass" : latest >= year - 2 ? "warn" : "fail";
  return make("copyright_year", status, String(latest));
}

function generatorCheck(html: string): AuditCheck {
  const generator = metaContent(html, "generator");
  if (!generator) return make("generator", "na");
  const value = generator.slice(0, 80);
  const version = (name: string) => {
    const match = new RegExp(`${name}\\s*(\\d+)`, "i").exec(generator);
    return match ? Number(match[1]) : null;
  };
  const wp = version("wordpress");
  const joomla = version("joomla");
  const drupal = version("drupal");
  const outdated =
    (wp !== null && wp < 5) ||
    (joomla !== null && joomla < 4) ||
    (drupal !== null && drupal < 8) ||
    /frontpage|golive|dreamweaver|webexpress/i.test(generator);
  return make("generator", outdated ? "warn" : "pass", value);
}

function legacyCheck(html: string): AuditCheck {
  const severe: string[] = [];
  const minor: string[] = [];
  if (/\.swf\b|application\/x-shockwave-flash/i.test(html)) severe.push("Flash");
  if (/<frameset\b|<frame\s/i.test(html)) severe.push("rámy (frameset)");
  if (/<marquee\b/i.test(html)) minor.push("marquee");
  if (/<font\s/i.test(html)) minor.push("značky font");
  if (/jquery[-.]1\.\d/i.test(html)) minor.push("jQuery 1.x");
  if (severe.length > 0) return make("legacy_tech", "fail", [...severe, ...minor].join(", "));
  if (minor.length > 0) return make("legacy_tech", "warn", minor.join(", "));
  return make("legacy_tech", "pass");
}

function seoChecks(html: string): AuditCheck[] {
  const title = decodeEntities(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? "")
    .replace(/\s+/g, " ")
    .trim();
  const titleCheck =
    title.length === 0
      ? make("title", "fail")
      : make("title", title.length < 10 ? "warn" : "pass", title.slice(0, 80));
  const description = metaContent(html, "description");
  const og = ["og:title", "og:image", "og:description"].some((key) => metaContent(html, key));
  const ldBlocks = [
    ...html.matchAll(
      /<script[^>]*type\s*=\s*["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi,
    ),
  ];
  const types = new Set<string>();
  for (const block of ldBlocks) {
    for (const match of (block[1] ?? "").matchAll(/"@type"\s*:\s*"([^"]+)"/g)) {
      if (match[1]) types.add(match[1]);
    }
  }
  return [
    titleCheck,
    description ? make("meta_description", "pass") : make("meta_description", "warn"),
    make("open_graph", og ? "pass" : "warn"),
    ldBlocks.length > 0
      ? make("structured_data", "pass", [...types].slice(0, 3).join(", ") || null)
      : make("structured_data", "warn"),
  ];
}

function socialCheck(links: string[]): AuditCheck {
  const found = new Set<SocialNetwork>();
  for (const link of links) {
    try {
      const network = socialNetworkOf(new URL(link));
      if (network) found.add(network);
    } catch {
      // relativní nebo neplatný odkaz – přeskočit
    }
  }
  const ordered = SOCIAL_NETWORKS.filter((network) => found.has(network));
  return ordered.length > 0
    ? make("social_links", "pass", ordered.join(", "))
    : make("social_links", "warn");
}

/** Kontroly nad HTML úvodní stránky (čistá funkce, bez sítě). */
export function analyzeHtml(html: string, ctx: AnalyzeContext): AuditCheck[] {
  const text = visibleText(html);
  const links = hrefs(html);
  const finalHttps = ctx.finalUrl.startsWith("https://");
  const startedHttp = ctx.url.startsWith("http://");

  const phone =
    links.some((link) => link.startsWith("tel:")) ||
    /(?:\+420[\s\u00a0]?)?\b\d{3}[\s\u00a0]?\d{3}[\s\u00a0]?\d{3}\b/.test(text);
  const email =
    links.some((link) => link.startsWith("mailto:")) || /[\w.+-]+@[\w-]+(?:\.[\w-]+)+/.test(text);
  const address = /\b\d{3}\s?\d{2}\s+\p{Lu}/u.test(text);
  const hours =
    /otevírací\s+doba|provozní\s+doba|otevřeno|po\s*[-–]\s*pá|pondělí|opening\s+hours/i.test(text);
  const bookingFound =
    /rezervac|rezervovat|objedn(?:at|ávk|ejte)|reservation|booking|reservio|bookio|reservanto/i.test(
      `${text} ${links.join(" ")}`,
    );
  const menuFound = /\bmenu\b|jídelní\s+lístek|polední|meníčk|ceník|nápojový\s+lístek/i.test(
    `${text} ${links.join(" ")}`,
  );

  let booking: AuditCheck;
  if (!BOOKING_CATEGORIES.has(ctx.category)) booking = make("booking", "na");
  else if (bookingFound) booking = make("booking", "pass");
  else booking = make("booking", BOOKING_REQUIRED.has(ctx.category) ? "fail" : "warn");

  return [
    make("https", finalHttps ? "pass" : "fail"),
    startedHttp ? make("http_redirect", finalHttps ? "pass" : "fail") : make("http_redirect", "na"),
    make("viewport", metaContent(html, "viewport") ? "pass" : "fail"),
    copyrightCheck(text, ctx.now),
    generatorCheck(html),
    legacyCheck(html),
    make("opening_hours", hours ? "pass" : "warn"),
    make("contact_phone", phone ? "pass" : "fail"),
    make("contact_email", email ? "pass" : "warn"),
    make("address", address ? "pass" : "warn"),
    booking,
    ctx.category === "food"
      ? make("menu_or_prices", menuFound ? "pass" : "fail")
      : make("menu_or_prices", "na"),
    ...seoChecks(html),
    socialCheck(links),
  ];
}

function band(score: number): CheckStatus {
  if (score >= 90) return "pass";
  if (score >= 50) return "warn";
  return "fail";
}

export function pageSpeedChecks(result: PageSpeedResult | null): AuditCheck[] {
  if (!result) {
    return [
      make("pagespeed_performance", "na"),
      make("pagespeed_seo", "na"),
      make("pagespeed_accessibility", "na"),
    ];
  }
  return [
    make("pagespeed_performance", band(result.performance), String(result.performance)),
    make("pagespeed_seo", band(result.seo), String(result.seo)),
    make("pagespeed_accessibility", band(result.accessibility), String(result.accessibility)),
  ];
}

export interface WebsiteAudit {
  checks: AuditCheck[];
  pagespeed: PageSpeedResult | null;
  /** Text úvodní stránky pro AI (prázdný, když web není dostupný) */
  excerpt: string;
}

export interface AuditDeps {
  http: { get: (url: string) => Promise<HttpResponse> };
  pagespeed?: (url: string) => Promise<PageSpeedResult | null>;
  category: BusinessCategory;
  now: Date;
}

function unreachable(reason: string): WebsiteAudit {
  return { checks: [make("reachable", "fail", reason)], pagespeed: null, excerpt: "" };
}

function failureReason(error: unknown): string {
  if (error instanceof RobotsDisallowedError) return "robots.txt zakazuje přístup";
  if (error instanceof HttpStatusError) return `web vrací chybu HTTP ${error.status}`;
  if (error instanceof Error && (error.name === "TimeoutError" || error.name === "AbortError")) {
    return "web neodpovídá (časový limit)";
  }
  const cause =
    error instanceof Error ? (error.cause as { code?: unknown } | undefined) : undefined;
  const code = typeof cause?.code === "string" ? cause.code : null;
  if (code === "ENOTFOUND" || code === "EAI_AGAIN") return "doména neexistuje nebo nemá DNS záznam";
  if (code && /CERT|SELF_SIGNED|UNABLE_TO_VERIFY|TLS/.test(code)) {
    return `neplatný certifikát HTTPS (${code})`;
  }
  if (code === "ECONNREFUSED" || code === "ECONNRESET" || code === "EHOSTUNREACH") {
    return `server odmítl spojení (${code})`;
  }
  const message = error instanceof Error ? error.message : String(error);
  return `web je nedostupný (${(code ?? message).slice(0, 80)})`;
}

const bareHost = (url: string) => new URL(url).hostname.replace(/^www\./, "").toLowerCase();

/** Stáhne úvodní stránku (přes ohleduplného klienta), zkontroluje ji a změří PageSpeed. */
export async function auditWebsite(website: string, deps: AuditDeps): Promise<WebsiteAudit> {
  let response: HttpResponse;
  try {
    response = await deps.http.get(website);
  } catch (error) {
    return unreachable(failureReason(error));
  }
  if (response.contentType && !/html/i.test(response.contentType)) {
    return unreachable(`není HTML stránka (${response.contentType.split(";")[0]})`);
  }
  const finalUrl = response.url || website;
  const network = socialNetworkOf(new URL(finalUrl));
  if (network) return unreachable(`web přesměrovává na ${network}`);

  const html = response.text.slice(0, MAX_HTML_BYTES);
  const redirected = bareHost(finalUrl) !== bareHost(website);
  const reachable = make(
    "reachable",
    "pass",
    redirected ? `přesměrováno na ${bareHost(finalUrl)}` : null,
  );

  let pagespeed: PageSpeedResult | null = null;
  if (deps.pagespeed) {
    try {
      pagespeed = await deps.pagespeed(finalUrl);
    } catch {
      pagespeed = null;
    }
  }
  return {
    checks: [
      reachable,
      ...analyzeHtml(html, { url: website, finalUrl, category: deps.category, now: deps.now }),
      ...pageSpeedChecks(pagespeed),
    ],
    pagespeed,
    excerpt: extractExcerpt(html),
  };
}
