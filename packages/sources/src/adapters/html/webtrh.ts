import { decodeEntities, htmlToText, innerOf } from "./text";

// ---------------------------------------------------------------------------------------
// webtrh.cz – veřejný výpis poptávek (/poptavky/) a detail poptávky (/poptavka/<slug>/).
// RSS a REST API má web vypnuté; robots.txt výpis i detail povoluje (ověřeno 13. 12. 2026).
// ---------------------------------------------------------------------------------------

export const WEBTRH_ORIGIN = "https://webtrh.cz";

export interface WebtrhListItem {
  slug: string;
  url: string;
  title: string;
  budgetText: string | null;
  category: string | null;
  createdText: string | null;
}

export interface WebtrhDetail {
  title: string | null;
  description: string;
  postedAt: string | null;
  budgetText: string | null;
  subcategories: string[];
  deadline: string | null;
  interested: number | null;
  postId: string | null;
  /** Popis je jen pro členy Premium/VIP (bez přihlášení stránka ukáže jen upozornění). */
  locked: boolean;
}

export interface ParsedBudget {
  min: number | null;
  max: number | null;
  currency: "CZK" | null;
  type: "fixed" | "hourly" | "unknown";
}

const POPTAVKA_URL = /^https:\/\/webtrh\.cz\/poptavka\/([a-z0-9-]+)\/?$/;

/** Položky výpisu: bloky .inquiry-box s odkazem na detail. */
export function parseWebtrhListing(html: string): WebtrhListItem[] {
  const items: WebtrhListItem[] = [];
  const seen = new Set<string>();
  const boxes = html.split(/<div class="inquiry-box[^"]*">/).slice(1);
  for (const box of boxes) {
    const href = /<a href="([^"]+)"/.exec(box)?.[1];
    const match = href ? POPTAVKA_URL.exec(href) : null;
    if (!href || !match?.[1] || seen.has(match[1])) continue;
    seen.add(match[1]);
    const titleHtml = innerOf(box, /<div class="title">\s*<span>/, "</span>");
    const metaValue = (label: string) => {
      const found = new RegExp(`${label}:\\s*<b>([^<]*)</b>`).exec(box)?.[1];
      return found ? decodeEntities(found).trim() : null;
    };
    const created = /<div class="created">([^<]*)<\/div>/.exec(box)?.[1];
    items.push({
      slug: match[1],
      url: href.endsWith("/") ? href : `${href}/`,
      title: titleHtml ? htmlToText(titleHtml) : match[1],
      budgetText: metaValue("Rozpočet"),
      category: metaValue("Kategorie"),
      createdText: created ? decodeEntities(created).trim() : null,
    });
  }
  return items;
}

function fieldValue(html: string, label: string): string | null {
  const block = new RegExp(
    `<div class="label">\\s*${label}\\s*</div>\\s*<div class="value">([\\s\\S]*?)</div>`,
  ).exec(html)?.[1];
  return block ? htmlToText(block).replace(/\s*\|\s*/g, " | ") : null;
}

/** Upozornění, které webtrh zobrazí místo popisu poptávky pro Premium/VIP. */
const LOCKED_PATTERN = /dostupná v Premium nebo VIP členství/i;

export function isWebtrhLocked(text: string): boolean {
  return LOCKED_PATTERN.test(text);
}

/** URL detailu poptávky podle slugu. */
export function webtrhDetailUrl(slug: string): string {
  return `${WEBTRH_ORIGIN}/poptavka/${slug}/`;
}

export function parseWebtrhDetail(html: string): WebtrhDetail {
  const titleHtml = innerOf(html, /<h1[^>]*>/, "</h1>");
  const article = innerOf(html, /<article[^>]*>/, "</article>");
  const posted = /"datePublished":"([^"]+)"/.exec(html)?.[1] ?? null;
  const deadline = /konec\s*<b>([^<]+)<\/b>/.exec(html)?.[1] ?? null;
  const interested = /<b>(\d+)<\/b>\s*zájemc/.exec(html)?.[1];
  const postId = /reagovat\/\?pid=(\d+)/.exec(html)?.[1] ?? null;
  const subcategories = fieldValue(html, "Podkategorie");
  const text = article ? htmlToText(article) : "";
  const locked = isWebtrhLocked(text);
  return {
    title: titleHtml ? htmlToText(titleHtml) : null,
    // Zamčený popis neukládáme – upozornění by AI hodnotila jako zadání
    description: locked ? "" : text,
    postedAt: posted && !Number.isNaN(Date.parse(posted)) ? new Date(posted).toISOString() : null,
    budgetText: fieldValue(html, "Rozpočet"),
    subcategories: subcategories ? subcategories.split(" | ").filter(Boolean) : [],
    deadline: deadline ? decodeEntities(deadline).trim() : null,
    interested: interested ? Number(interested) : null,
    postId,
    locked,
  };
}

function toAmount(value: string, unit: string | undefined): number {
  const number = Number(value.replace(/\s/g, "").replace(",", "."));
  const multiplier = /tis/i.test(unit ?? "") ? 1000 : /mil/i.test(unit ?? "") ? 1_000_000 : 1;
  return number * multiplier;
}

/** „25 - 50 tisíc Kč“, „do 2 tisíc Kč“, „nad 200 tisíc Kč“, „500 Kč/hod“, „dohodou“. */
export function parseWebtrhBudget(text: string | null): ParsedBudget {
  const unknown: ParsedBudget = { min: null, max: null, currency: null, type: "unknown" };
  if (!text) return unknown;
  const normalized = text.replace(/\u00a0/g, " ").toLowerCase();
  if (!/kč|czk/.test(normalized)) return unknown;
  const type = /hod|\/h\b/.test(normalized) ? "hourly" : "fixed";
  const num = "(\\d[\\d\\s]*(?:[.,]\\d+)?)\\s*(tis\\w*|mil\\w*)?";
  const range = new RegExp(`${num}\\s*[-–]\\s*${num}`).exec(normalized);
  if (range?.[1] && range[3]) {
    // „25 - 50 tisíc“: jednotka u horní hranice platí i pro dolní
    const unit = range[4] ?? range[2];
    return {
      min: toAmount(range[1], range[2] ?? unit),
      max: toAmount(range[3], unit),
      currency: "CZK",
      type,
    };
  }
  const single = new RegExp(num).exec(normalized);
  if (!single?.[1]) return unknown;
  const amount = toAmount(single[1], single[2]);
  if (/\bdo\b|max/.test(normalized)) return { min: null, max: amount, currency: "CZK", type };
  if (/\bnad\b|\bod\b|min/.test(normalized))
    return { min: amount, max: null, currency: "CZK", type };
  return { min: amount, max: amount, currency: "CZK", type };
}

/** Relativní „před 8 hod“ / „před 2 dny“ → přibližný ISO čas (fallback, když detail nemá datum). */
export function parseRelativeCzech(text: string | null, now: Date): string | null {
  if (!text) return null;
  const match = /před\s+(\d+)\s*(min|hod|den|dn|týd|měs)/i.exec(text);
  if (!match?.[1] || !match[2]) return null;
  const value = Number(match[1]);
  const unit = match[2].toLowerCase();
  const minutes =
    unit === "min"
      ? value
      : unit === "hod"
        ? value * 60
        : unit.startsWith("d")
          ? value * 1440
          : unit === "týd"
            ? value * 10080
            : value * 43200;
  return new Date(now.getTime() - minutes * 60_000).toISOString();
}
