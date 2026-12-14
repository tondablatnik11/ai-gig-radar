import type { ApiJob } from "../api/providers";
import { decodeEntities, htmlToText } from "./text";
import { parseWebtrhBudget } from "./webtrh";

// ---------------------------------------------------------------------------------------
// Další veřejné HTML výpisy (typ zdroje "html", parser podle config.parser).
// Ověřeno 14. 12. 2026: robots.txt výpis i detail povoluje a podmínky automatické čtení
// veřejných stránek nezakazují. Useme je vyřazené – jeho podmínky scraping výslovně zakazují.
//  - ePoptávka (poptavky.epoptavka.cz): výpis kategorie → detail s JSON-LD „Demand“.
//  - PeoplePerHour: stránka kategorie obsahuje JSON se všemi projekty včetně popisu,
//    detail se proto nestahuje.
// ---------------------------------------------------------------------------------------

export const PORTAL_PARSERS = ["epoptavka", "peopleperhour"] as const;
export type PortalParser = (typeof PORTAL_PARSERS)[number];

/** Položka výpisu; `job` je vyplněný, když výpis obsahuje všechno a detail není potřeba. */
export interface PortalListItem {
  id: string;
  url: string;
  title: string;
  postedAt: string | null;
  job: ApiJob | null;
  meta: Record<string, string | null>;
}

export interface PortalSite {
  parser: PortalParser;
  defaultListUrls: string[];
  /** URL n-té stránky výpisu (n ≥ 1). */
  pageUrl(listUrl: string, page: number): string;
  parseListing(html: string): PortalListItem[];
  /** Detail poptávky → hotový kandidát; null = stránka nemá očekávaný obsah. */
  parseDetail?(html: string, item: PortalListItem): ApiJob | null;
}

type Json = Record<string, unknown>;

function asRecord(value: unknown): Json {
  return value && typeof value === "object" && !Array.isArray(value) ? (value as Json) : {};
}

function str(value: unknown): string | null {
  return typeof value === "string" && value.trim() ? value.trim() : null;
}

function num(value: unknown): number | null {
  const parsed = typeof value === "string" ? Number(value) : value;
  return typeof parsed === "number" && Number.isFinite(parsed) && parsed > 0 ? parsed : null;
}

function clip(text: string, max = 20_000): string {
  return text.length > max ? `${text.slice(0, max)}…` : text;
}

function withPage(listUrl: string, page: number): string {
  if (page <= 1) return listUrl;
  const url = new URL(listUrl);
  url.searchParams.set("page", String(page));
  return url.toString();
}

/** Bloky <script type="application/ld+json"> jako objekty (nevalidní bloky přeskočí). */
export function readJsonLd(html: string): Json[] {
  const blocks: Json[] = [];
  const pattern = /<script[^>]*type="application\/ld\+json"[^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of html.matchAll(pattern)) {
    try {
      const parsed: unknown = JSON.parse(match[1] ?? "");
      for (const item of Array.isArray(parsed) ? parsed : [parsed]) {
        const record = asRecord(item);
        blocks.push(
          record,
          ...(Array.isArray(record["@graph"]) ? record["@graph"] : []).map(asRecord),
        );
      }
    } catch {
      // Rozbitý blok strukturovaných dat ignorujeme
    }
  }
  return blocks;
}

/**
 * Objekt JSON začínající na indexu `start` (znak „{“) – hledá párovou závorku s ohledem
 * na řetězce, takže nevadí, co za objektem ve skriptu následuje.
 */
export function extractJsonObject(text: string, start: number): unknown {
  if (text[start] !== "{") return null;
  let depth = 0;
  let inString = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (char === "\\") index += 1;
      else if (char === '"') inString = false;
      continue;
    }
    if (char === '"') inString = true;
    else if (char === "{") depth += 1;
    else if (char === "}") {
      depth -= 1;
      if (depth === 0) {
        try {
          return JSON.parse(text.slice(start, index + 1));
        } catch {
          return null;
        }
      }
    }
  }
  return null;
}

// --- ePoptávka ------------------------------------------------------------------------

export const EPOPTAVKA_ORIGIN = "https://poptavky.epoptavka.cz";

const EP_ITEM =
  /<a[^>]*href="(https:\/\/poptavky\.epoptavka\.cz\/poptavka\/(\d+)-[a-z0-9-]+)"[^>]*>\s*<h4[^>]*>([\s\S]*?)<\/h4>\s*<\/a>\s*<ul[^>]*>([\s\S]*?)<\/ul>/g;

/** „16. 10. 2026“ → ISO (den bez času; poledne UTC, aby datum nepřeskočilo zónou). */
export function parseCzechDate(text: string | null): string | null {
  const match = text ? /(\d{1,2})\.\s*(\d{1,2})\.\s*(\d{4})/.exec(text) : null;
  if (!match) return null;
  const date = new Date(Date.UTC(Number(match[3]), Number(match[2]) - 1, Number(match[1]), 12));
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

function iconValue(block: string, icon: string): string | null {
  const found = new RegExp(`${icon}"></i>\\s*(?:<a[^>]*>)?([^<]+)`).exec(block)?.[1];
  const value = found ? decodeEntities(found).replace(/\s+/g, " ").trim() : "";
  return value || null;
}

/** „Poptávám: tvorbu webu“ → „Tvorbu webu“. */
function cleanEpTitle(title: string): string {
  const stripped = title.replace(/^poptávám:\s*/i, "").trim();
  return stripped ? stripped[0]!.toLocaleUpperCase("cs") + stripped.slice(1) : title;
}

export function parseEpoptavkaListing(html: string): PortalListItem[] {
  const items: PortalListItem[] = [];
  const seen = new Set<string>();
  for (const match of html.matchAll(EP_ITEM)) {
    const [, url, id, titleHtml, meta] = match;
    if (!url || !id || seen.has(id)) continue;
    seen.add(id);
    items.push({
      id,
      url,
      title: cleanEpTitle(htmlToText(titleHtml ?? "")),
      postedAt: parseCzechDate(iconValue(meta ?? "", "fa-calendar")),
      job: null,
      meta: {
        region: iconValue(meta ?? "", "fa-map-marker-alt"),
        category: iconValue(meta ?? "", "fa-folder-open"),
      },
    });
  }
  return items;
}

export function parseEpoptavkaDetail(html: string, item: PortalListItem): ApiJob | null {
  const demand = readJsonLd(html).find((block) => block["@type"] === "Demand");
  const description = str(demand?.description)?.replace(/\r\n?/g, "\n") ?? null;
  if (!description) return null;
  const budgetRaw =
    /Předpokládaná hodnota<\/div>\s*<div[^>]*>([^<]+)<\/div>/.exec(html)?.[1] ?? null;
  const budgetText = budgetRaw ? decodeEntities(budgetRaw).trim() : null;
  const budget = parseWebtrhBudget(budgetText);
  return {
    externalId: `epoptavka-${item.id}`,
    url: item.url,
    title: cleanEpTitle(str(demand?.name) ?? item.title),
    description: clip(description),
    budgetMin: budget.min,
    budgetMax: budget.max,
    currency: budget.currency,
    budgetType: budget.type,
    language: "cs",
    postedAt: item.postedAt,
    bidsCount: null,
    raw: {
      portal: "epoptavka",
      budgetText,
      region: item.meta.region ?? null,
      categories: item.meta.category ? [item.meta.category] : [],
    },
  };
}

export const epoptavkaSite: PortalSite = {
  parser: "epoptavka",
  defaultListUrls: [`${EPOPTAVKA_ORIGIN}/it-software`],
  pageUrl: withPage,
  parseListing: parseEpoptavkaListing,
  parseDetail: parseEpoptavkaDetail,
};

// --- PeoplePerHour --------------------------------------------------------------------

export const PEOPLEPERHOUR_ORIGIN = "https://www.peopleperhour.com";
const PPH_STATE_MARKER = "window.PPHReact.initialState=";

/** „2026-12-11 09:28:52“ (čas Londýna; v zimě = UTC) → ISO. */
function pphDate(value: unknown): string | null {
  const text = str(value);
  if (!text) return null;
  const date = new Date(`${text.replace(" ", "T")}Z`);
  return Number.isNaN(date.getTime()) ? null : date.toISOString();
}

export function parsePeoplePerHourListing(html: string): PortalListItem[] {
  const start = html.indexOf(PPH_STATE_MARKER);
  if (start < 0) return [];
  const state = asRecord(extractJsonObject(html, start + PPH_STATE_MARKER.length));
  const projects = asRecord(asRecord(state.entities).projects);
  const items: PortalListItem[] = [];
  for (const entry of Object.values(projects)) {
    const attrs = asRecord(asRecord(entry).attributes);
    const id = num(attrs.proj_id);
    const title = str(attrs.title);
    const url = str(attrs.url);
    if (!id || !title || !url?.startsWith(`${PEOPLEPERHOUR_ORIGIN}/`)) continue;
    if (attrs.item_type !== "job" || attrs.item_state !== "open") continue;
    const amount = num(attrs.budget);
    const currency = str(attrs.currency);
    const hasBudget = amount !== null && currency !== null && /^[A-Z]{3}$/.test(currency);
    const type =
      attrs.project_type === "hourly"
        ? "hourly"
        : attrs.project_type === "fixed_price"
          ? "fixed"
          : "unknown";
    const postedAt = pphDate(attrs.posted_dt);
    const category = str(asRecord(attrs.category).cate_name);
    const subcategory = str(asRecord(attrs.sub_category).subcate_name);
    items.push({
      id: String(id),
      url,
      title,
      postedAt,
      meta: { category, subcategory },
      job: {
        externalId: `pph-${id}`,
        url,
        title,
        description: clip(str(attrs.proj_desc) ?? ""),
        budgetMin: hasBudget ? amount : null,
        budgetMax: hasBudget ? amount : null,
        currency: hasBudget ? currency : null,
        budgetType: type,
        language: "en",
        postedAt,
        bidsCount: typeof attrs.proposalCount === "number" ? attrs.proposalCount : null,
        raw: {
          portal: "peopleperhour",
          categories: [category, subcategory].filter(Boolean),
          locationType: str(attrs.location_type),
          expiresAt: pphDate(attrs.expiry_dt),
          prefunded: attrs.isPreFundedJob === true,
        },
      },
    });
  }
  return items;
}

export const peoplePerHourSite: PortalSite = {
  parser: "peopleperhour",
  defaultListUrls: [`${PEOPLEPERHOUR_ORIGIN}/freelance-jobs/technology-programming`],
  pageUrl: withPage,
  parseListing: parsePeoplePerHourListing,
};

export const PORTAL_SITES: Record<PortalParser, PortalSite> = {
  epoptavka: epoptavkaSite,
  peopleperhour: peoplePerHourSite,
};
