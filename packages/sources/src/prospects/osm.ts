import type { BusinessCandidate, BusinessCategory, SocialNetwork } from "@gig-radar/core/db";
import { DEFAULT_USER_AGENT } from "../http";

/**
 * Sběr místních podniků z OpenStreetMap přes Overpass API (data ODbL – v UI uvádět
 * „© přispěvatelé OpenStreetMap“). Kraj se prochází po obvodech ORP (admin_level=6),
 * protože okresy v OSM kódy ISO nemají; seznam obvodů se načítá z Overpassu.
 */

export const OVERPASS_ENDPOINTS = [
  "https://overpass-api.de/api/interpreter",
  "https://lz4.overpass-api.de/api/interpreter",
  "https://overpass.private.coffee/api/interpreter",
  "https://overpass.kumi.systems/api/interpreter",
];

/** Offset, kterým Overpass převádí ID relace na ID oblasti. */
const AREA_OFFSET = 3_600_000_000;
const REQUEST_TIMEOUT_MS = 200_000;
const SAME_PLACE_METERS = 60;

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

interface MinimalLogger {
  info: (obj: object, msg?: string) => void;
  warn: (obj: object, msg?: string) => void;
}

export interface OverpassDeps {
  fetch?: typeof fetch;
  endpoints?: string[];
  logger: MinimalLogger;
  /** Kolik kol přes všechny servery (výchozí 2) a pauza mezi koly (výchozí 45 s). */
  rounds?: number;
  retryDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

interface OverpassElement {
  type?: string;
  id?: number;
  lat?: number;
  lon?: number;
  center?: { lat?: number; lon?: number };
  tags?: Record<string, string>;
}

export interface District {
  /** ID relace OSM (jako text) */
  id: string;
  name: string;
}

// ---------------------------------------------------------------------------
// Dotazy
// ---------------------------------------------------------------------------

export function buildDistrictListQuery(regionCode: string): string {
  return `[out:json][timeout:90];area["ISO3166-2"="${regionCode}"]->.kraj;rel(area.kraj)[boundary=administrative][admin_level=6];out tags;`;
}

const AMENITY =
  "restaurant|cafe|bar|pub|fast_food|ice_cream|biergarten|dentist|doctors|veterinary|clinic|pharmacy|driving_school|language_school|music_school|car_wash|car_rental";
const TOURISM = "hotel|guest_house|hostel|motel|apartment|chalet|camp_site";
const LEISURE = "fitness_centre|sports_centre|dance|bowling_alley|escape_game";
const OFFICE =
  "accountant|lawyer|architect|estate_agent|insurance|tax_advisor|travel_agent|it|notary|graphic_design|consulting|photographer|financial_advisor";

export function buildBusinessQuery(relationId: string): string {
  const area = AREA_OFFSET + Number(relationId);
  return [
    `[out:json][timeout:180];`,
    `area(id:${area})->.a;`,
    `(`,
    `nwr(area.a)["name"]["shop"];`,
    `nwr(area.a)["name"]["amenity"~"^(${AMENITY})$"];`,
    `nwr(area.a)["name"]["tourism"~"^(${TOURISM})$"];`,
    `nwr(area.a)["name"]["craft"];`,
    `nwr(area.a)["name"]["healthcare"];`,
    `nwr(area.a)["name"]["leisure"~"^(${LEISURE})$"];`,
    `nwr(area.a)["name"]["office"~"^(${OFFICE})$"];`,
    `);`,
    `out center tags;`,
  ].join("");
}

// ---------------------------------------------------------------------------
// Volání Overpassu
// ---------------------------------------------------------------------------

/** Pošle dotaz na první funkční server; chybová stránka i runtime error znamenají selhání. */
export async function queryOverpass(query: string, deps: OverpassDeps): Promise<unknown> {
  const fetchFn = deps.fetch ?? fetch;
  const endpoints = deps.endpoints ?? OVERPASS_ENDPOINTS;
  const rounds = deps.rounds ?? 2;
  const sleep = deps.sleep ?? defaultSleep;
  const problems: string[] = [];
  for (let round = 0; round < rounds; round += 1) {
    if (round > 0) {
      deps.logger.warn({ round: round + 1 }, "Overpass: další kolo pokusů po pauze");
      await sleep(deps.retryDelayMs ?? 45_000);
    }
    const result = await tryEndpoints(query, endpoints, fetchFn, deps.logger, problems);
    if (result.ok) return result.json;
  }
  throw new Error(
    `Overpass: všechny servery selhaly (${problems.slice(-endpoints.length).join("; ")})`,
  );
}

async function tryEndpoints(
  query: string,
  endpoints: string[],
  fetchFn: typeof fetch,
  logger: MinimalLogger,
  problems: string[],
): Promise<{ ok: true; json: unknown } | { ok: false }> {
  for (const endpoint of endpoints) {
    const host = new URL(endpoint).host;
    try {
      const response = await fetchFn(endpoint, {
        method: "POST",
        headers: {
          "user-agent": DEFAULT_USER_AGENT,
          "content-type": "application/x-www-form-urlencoded",
          accept: "application/json",
        },
        body: new URLSearchParams({ data: query }).toString(),
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
      });
      const text = await response.text();
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      let json: unknown;
      try {
        json = JSON.parse(text);
      } catch {
        throw new Error("odpověď není JSON");
      }
      const remark = (json as { remark?: unknown }).remark;
      if (typeof remark === "string" && /error/i.test(remark)) {
        throw new Error(`chyba serveru: ${remark.slice(0, 120)}`);
      }
      return { ok: true, json };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      problems.push(`${host}: ${reason}`);
      logger.warn({ host, reason }, "Overpass server selhal, zkouším další");
    }
  }
  return { ok: false };
}

function elementsOf(json: unknown): OverpassElement[] {
  const elements = (json as { elements?: unknown })?.elements;
  return Array.isArray(elements) ? (elements as OverpassElement[]) : [];
}

export function parseDistricts(json: unknown): District[] {
  return elementsOf(json)
    .filter((el) => el.type === "relation" && typeof el.id === "number" && el.tags?.name)
    .map((el) => ({
      id: String(el.id),
      name: (el.tags?.name ?? "").replace(/^SO ORP\s+/i, "").trim(),
    }))
    .sort((a, b) => a.name.localeCompare(b.name, "cs"));
}

// ---------------------------------------------------------------------------
// Převod prvků na podniky
// ---------------------------------------------------------------------------

const SHOP_BEAUTY = new Set(["hairdresser", "beauty", "cosmetics", "massage", "tattoo", "nails"]);
const SHOP_AUTO = new Set(["car", "car_repair", "car_parts", "tyres", "motorcycle"]);
const AMENITY_FOOD = new Set([
  "restaurant",
  "cafe",
  "bar",
  "pub",
  "fast_food",
  "ice_cream",
  "biergarten",
]);
const AMENITY_HEALTH = new Set(["dentist", "doctors", "veterinary", "clinic", "pharmacy"]);
const AMENITY_EDUCATION = new Set(["driving_school", "language_school", "music_school"]);
const AMENITY_AUTO = new Set(["car_wash", "car_rental"]);
const TOURISM_SET = new Set(TOURISM.split("|"));
const LEISURE_SET = new Set(LEISURE.split("|"));
const OFFICE_SET = new Set(OFFICE.split("|"));

/** Kategorie podniku podle tagů OSM; null = typ, který neoslovujeme. */
export function categorize(tags: Record<string, string>): BusinessCategory | null {
  const { shop, amenity, tourism, craft, healthcare, leisure, office } = tags;
  if (shop) {
    if (SHOP_BEAUTY.has(shop)) return "beauty";
    if (SHOP_AUTO.has(shop)) return "auto";
    return "shop";
  }
  if (amenity) {
    if (AMENITY_FOOD.has(amenity)) return "food";
    if (AMENITY_HEALTH.has(amenity)) return "health";
    if (AMENITY_EDUCATION.has(amenity)) return "education";
    if (AMENITY_AUTO.has(amenity)) return "auto";
  }
  if (tourism && TOURISM_SET.has(tourism)) return "accommodation";
  if (craft) return "crafts";
  if (healthcare) return "health";
  if (leisure && LEISURE_SET.has(leisure)) return "sport";
  if (office && OFFICE_SET.has(office)) return "office";
  return null;
}

const SOCIAL_HOSTS: Record<SocialNetwork, string[]> = {
  facebook: ["facebook.com", "fb.com", "fb.me"],
  instagram: ["instagram.com"],
  tiktok: ["tiktok.com"],
  youtube: ["youtube.com", "youtu.be"],
  linkedin: ["linkedin.com"],
};

const SOCIAL_BASE: Record<SocialNetwork, string> = {
  facebook: "https://www.facebook.com/",
  instagram: "https://www.instagram.com/",
  tiktok: "https://www.tiktok.com/@",
  youtube: "https://www.youtube.com/@",
  linkedin: "https://www.linkedin.com/company/",
};

function parseUrl(value: string): URL | null {
  const trimmed = value.trim().split(/[;\s]/)[0] ?? "";
  if (!trimmed) return null;
  const withScheme = /^https?:\/\//i.test(trimmed) ? trimmed : `https://${trimmed}`;
  try {
    const url = new URL(withScheme);
    if (!["http:", "https:"].includes(url.protocol) || !url.hostname.includes(".")) return null;
    // Odkaz s přihlašovacími údaji (user:heslo@) nikdy neukládáme
    if (url.username || url.password) return null;
    return url;
  } catch {
    return null;
  }
}

/** Sociální síť podle hostitele URL (null = běžný web). */
export function socialNetworkOf(url: URL): SocialNetwork | null {
  const host = url.hostname.replace(/^(www\.|m\.)/, "");
  for (const network of Object.keys(SOCIAL_HOSTS) as SocialNetwork[]) {
    if (SOCIAL_HOSTS[network].some((h) => host === h || host.endsWith(`.${h}`))) return network;
  }
  return null;
}

function socialUrl(network: SocialNetwork, value: string): string | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  if (/^https?:\/\//i.test(trimmed) || trimmed.includes(".com")) {
    return parseUrl(trimmed)?.toString().replace(/\/$/, "") ?? null;
  }
  const handle = trimmed.replace(/^@/, "");
  return /^[\w.-]+$/.test(handle) ? `${SOCIAL_BASE[network]}${handle}` : null;
}

/** Název bez diakritiky, velikosti písmen a interpunkce (pro shodu řetězců a duplicit). */
export function normalizeName(name: string): string {
  return name
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function addressOf(tags: Record<string, string>): string | null {
  const street = tags["addr:street"] ?? tags["addr:place"];
  const number =
    tags["addr:housenumber"] ?? tags["addr:conscriptionnumber"] ?? tags["addr:streetnumber"];
  const city = tags["addr:city"];
  const line = [street, number].filter(Boolean).join(" ");
  const parts = [line, city].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : null;
}

export interface ParseContext {
  regionCode: string;
  district: string;
  chains: Set<string>;
}

export function parseOverpass(json: unknown, ctx: ParseContext): BusinessCandidate[] {
  const items: BusinessCandidate[] = [];
  for (const el of elementsOf(json)) {
    const tags = el.tags ?? {};
    const name = tags.name?.trim();
    if (!name || typeof el.id !== "number") continue;
    if (el.type !== "node" && el.type !== "way" && el.type !== "relation") continue;
    const category = categorize(tags);
    if (!category) continue;

    const socials: Partial<Record<SocialNetwork, string>> = {};
    let website: string | null = null;
    const rawWebsite = tags.website ?? tags["contact:website"] ?? tags.url;
    if (rawWebsite) {
      const url = parseUrl(rawWebsite);
      const network = url ? socialNetworkOf(url) : null;
      if (url && network) socials[network] = url.toString();
      else if (url) website = url.toString();
    }
    for (const network of Object.keys(SOCIAL_HOSTS) as SocialNetwork[]) {
      const value = tags[`contact:${network}`] ?? tags[network];
      if (!value || socials[network]) continue;
      const url = socialUrl(network, value);
      if (url) socials[network] = url;
    }

    const normalized = normalizeName(name);
    const brand = tags.brand ? normalizeName(tags.brand) : null;
    const isChain =
      Boolean(tags["brand:wikidata"]) ||
      ctx.chains.has(normalized) ||
      (brand !== null && ctx.chains.has(brand));

    items.push({
      osmType: el.type,
      osmId: el.id,
      name,
      category,
      regionCode: ctx.regionCode,
      district: ctx.district,
      municipality: tags["addr:city"] ?? tags["addr:place"] ?? null,
      address: addressOf(tags),
      lat: el.lat ?? el.center?.lat ?? null,
      lon: el.lon ?? el.center?.lon ?? null,
      website,
      socials,
      phone: tags.phone ?? tags["contact:phone"] ?? null,
      email: tags.email ?? tags["contact:email"] ?? null,
      isChain,
    });
  }
  return items;
}

function distanceMeters(a: BusinessCandidate, b: BusinessCandidate): number {
  if (a.lat === null || a.lon === null || b.lat === null || b.lon === null) return Infinity;
  const rad = Math.PI / 180;
  const dLat = (b.lat - a.lat) * rad;
  const dLon = (b.lon - a.lon) * rad;
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * 6_371_000 * Math.asin(Math.sqrt(h));
}

function richness(item: BusinessCandidate): number {
  return (item.website ? 10 : 0) + Object.keys(item.socials).length + (item.phone ? 1 : 0);
}

/**
 * Odstraní duplicity: stejný prvek OSM vícekrát a stejný podnik zakreslený jako bod
 * i budova (stejný název do 60 m). Ponechá záznam s více údaji.
 */
export function dedupeCandidates(items: BusinessCandidate[]): BusinessCandidate[] {
  const seen = new Set<string>();
  const kept: BusinessCandidate[] = [];
  for (const item of items) {
    const key = `${item.osmType}:${item.osmId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const name = normalizeName(item.name);
    const index = kept.findIndex(
      (other) =>
        normalizeName(other.name) === name && distanceMeters(other, item) <= SAME_PLACE_METERS,
    );
    if (index === -1) kept.push(item);
    else if (richness(item) > richness(kept[index]!)) kept[index] = item;
  }
  return kept;
}

// ---------------------------------------------------------------------------
// Sběr kraje
// ---------------------------------------------------------------------------

export interface CollectDeps {
  query: (text: string) => Promise<unknown>;
  chains: Set<string>;
  maxDistricts: number;
  delayMs: number;
  logger: MinimalLogger;
  sleep?: (ms: number) => Promise<void>;
}

export interface CollectResult {
  items: BusinessCandidate[];
  /** Obvody (ve tvaru „id|název“), které zbývají na další běh */
  pendingDistricts: string[];
  failed: string[];
  /** Kolik obvodů se načetlo, pokud se seznam stahoval znovu (jinak 0) */
  districtsListed: number;
}

/**
 * Zpracuje až `maxDistricts` obvodů kraje. Prázdný kurzor = začít znovu od seznamu obvodů.
 * Neúspěšný obvod zůstane v kurzoru a doběhne příště.
 */
export async function collectRegion(
  region: { code: string; pendingDistricts: string[] },
  deps: CollectDeps,
): Promise<CollectResult> {
  const sleep = deps.sleep ?? defaultSleep;
  let pending = region.pendingDistricts;
  let districtsListed = 0;
  if (pending.length === 0) {
    const districts = parseDistricts(await deps.query(buildDistrictListQuery(region.code)));
    if (districts.length === 0)
      throw new Error(`Kraj ${region.code}: Overpass nevrátil žádné obvody`);
    pending = districts.map((district) => `${district.id}|${district.name}`);
    districtsListed = districts.length;
    await sleep(deps.delayMs);
  }

  const batch = pending.slice(0, deps.maxDistricts);
  const done = new Set<string>();
  const failed: string[] = [];
  const items: BusinessCandidate[] = [];
  for (const [index, entry] of batch.entries()) {
    const [id = "", name = id] = entry.split("|");
    try {
      const json = await deps.query(buildBusinessQuery(id));
      const parsed = parseOverpass(json, {
        regionCode: region.code,
        district: name,
        chains: deps.chains,
      });
      items.push(...parsed);
      done.add(entry);
      deps.logger.info(
        { region: region.code, district: name, found: parsed.length },
        "Obvod sebrán",
      );
    } catch (error) {
      failed.push(name);
      deps.logger.warn(
        {
          region: region.code,
          district: name,
          reason: error instanceof Error ? error.message : String(error),
        },
        "Obvod se nepodařilo sebrat",
      );
    }
    if (index < batch.length - 1) await sleep(deps.delayMs);
  }

  return {
    items: dedupeCandidates(items),
    pendingDistricts: pending.filter((entry) => !done.has(entry)),
    failed,
    districtsListed,
  };
}
