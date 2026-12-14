import { assertNoError, type DbClient } from "./client";
import type { Json, Tables, TablesInsert, TablesUpdate } from "./database.types";

/**
 * Hledání klientů: kraje, místní podniky a jejich audity.
 * Podniky pocházejí z OpenStreetMap (případně Google Places – trvale jen place_id).
 */

export type ProspectRegionRow = Tables<"prospect_regions">;
export type BusinessRow = Tables<"businesses">;
export type BusinessAuditRow = Tables<"business_audits">;

export const BUSINESS_STATUSES = [
  "new",
  "audited",
  "lead",
  "contacted",
  "replied",
  "won",
  "not_interested",
  "ignored",
] as const;
export type BusinessStatus = (typeof BUSINESS_STATUSES)[number];

/** Stavy, ve kterých už podnik řeší uživatel – automatika je nemění. */
export const HANDLED_STATUSES: readonly BusinessStatus[] = [
  "contacted",
  "replied",
  "won",
  "not_interested",
  "ignored",
];

export const BUSINESS_CATEGORIES = [
  "shop",
  "food",
  "accommodation",
  "beauty",
  "crafts",
  "auto",
  "health",
  "sport",
  "education",
  "office",
  "services",
  "other",
] as const;
export type BusinessCategory = (typeof BUSINESS_CATEGORIES)[number];

export const SOCIAL_NETWORKS = ["facebook", "instagram", "tiktok", "youtube", "linkedin"] as const;
export type SocialNetwork = (typeof SOCIAL_NETWORKS)[number];

/** Podnik tak, jak ho vrátí sběr (před uložením). */
export interface BusinessCandidate {
  osmType: "node" | "way" | "relation";
  osmId: number;
  name: string;
  category: BusinessCategory;
  regionCode: string;
  district: string | null;
  municipality: string | null;
  address: string | null;
  lat: number | null;
  lon: number | null;
  website: string | null;
  socials: Partial<Record<SocialNetwork, string>>;
  phone: string | null;
  email: string | null;
  isChain: boolean;
}

/** Postup sběru kraje: okresy, které ještě čekají. */
export interface RegionCursor {
  pendingDistricts: string[];
}

const UPSERT_CHUNK = 500;

// ---------------------------------------------------------------------------
// Kraje
// ---------------------------------------------------------------------------

export async function listProspectRegions(db: DbClient): Promise<ProspectRegionRow[]> {
  const { data, error } = await db
    .from("prospect_regions")
    .select("*")
    .order("priority")
    .order("name");
  assertNoError(error, "Načtení krajů");
  return data ?? [];
}

export async function setRegionEnabled(
  db: DbClient,
  code: string,
  enabled: boolean,
): Promise<void> {
  const { error } = await db.from("prospect_regions").update({ enabled }).eq("code", code);
  assertNoError(error, `Přepnutí kraje ${code}`);
}

/** Uloží postup sběru; `collectedAt` se zapíše jen po dokončení celého kraje. */
export async function saveRegionCursor(
  db: DbClient,
  code: string,
  cursor: RegionCursor,
  collectedAt: Date | null,
): Promise<void> {
  const patch: TablesUpdate<"prospect_regions"> = {
    cursor: { pendingDistricts: cursor.pendingDistricts },
  };
  if (collectedAt) patch.last_collected_at = collectedAt.toISOString();
  const { error } = await db.from("prospect_regions").update(patch).eq("code", code);
  assertNoError(error, `Uložení postupu kraje ${code}`);
}

export function readRegionCursor(value: Json): RegionCursor {
  const raw =
    value && typeof value === "object" && !Array.isArray(value) ? value.pendingDistricts : null;
  const pending = Array.isArray(raw) ? raw.filter((item) => typeof item === "string") : [];
  return { pendingDistricts: pending as string[] };
}

export interface RegionStats {
  collected: number;
  audited: number;
  leads: number;
  contacted: number;
}

export async function getRegionStats(db: DbClient): Promise<Map<string, RegionStats>> {
  const { data, error } = await db.from("prospect_region_stats").select("*");
  assertNoError(error, "Statistiky krajů");
  const stats = new Map<string, RegionStats>();
  for (const row of data ?? []) {
    if (!row.region_code) continue;
    stats.set(row.region_code, {
      collected: Number(row.collected ?? 0),
      audited: Number(row.audited ?? 0),
      leads: Number(row.leads ?? 0),
      contacted: Number(row.contacted ?? 0),
    });
  }
  return stats;
}

// ---------------------------------------------------------------------------
// Podniky
// ---------------------------------------------------------------------------

function toRow(item: BusinessCandidate): TablesInsert<"businesses"> {
  return {
    osm_type: item.osmType,
    osm_id: item.osmId,
    name: item.name,
    category: item.category,
    region_code: item.regionCode,
    district: item.district,
    municipality: item.municipality,
    address: item.address,
    lat: item.lat,
    lon: item.lon,
    website: item.website,
    website_source: item.website ? "osm" : null,
    socials: item.socials,
    phone: item.phone,
    email: item.email,
    is_chain: item.isChain,
  };
}

/**
 * Založí nové podniky a aktualizuje údaje existujících (podle OSM identity).
 * Stav, poznámky a Google place_id zůstávají – ty spravuje uživatel nebo jiný krok.
 */
export async function upsertBusinesses(
  db: DbClient,
  items: BusinessCandidate[],
): Promise<{ inserted: number; updated: number }> {
  let inserted = 0;
  let updated = 0;
  for (let start = 0; start < items.length; start += UPSERT_CHUNK) {
    const rows = items.slice(start, start + UPSERT_CHUNK).map(toRow);
    const { data, error } = await db
      .from("businesses")
      .upsert(rows, { onConflict: "osm_type,osm_id" })
      .select("created_at, updated_at");
    assertNoError(error, "Uložení podniků");
    for (const row of data ?? []) {
      // Nový řádek má created_at = updated_at (stejná transakce); update posune updated_at.
      if (row.created_at === row.updated_at) inserted += 1;
      else updated += 1;
    }
  }
  return { inserted, updated };
}

/**
 * Podniky k (opětovnému) auditu: nové, nebo s prošlým `next_audit_at` ve stavu audited/lead.
 * Jen zapnuté kraje podle priority, bez řetězců, podniky s webem napřed.
 */
export async function listBusinessesForAudit(
  db: DbClient,
  options: { limit: number; now: Date },
): Promise<BusinessRow[]> {
  const { data: regions, error: regionError } = await db
    .from("prospect_regions")
    .select("code, priority")
    .eq("enabled", true)
    .order("priority");
  assertNoError(regionError, "Načtení zapnutých krajů");

  const result: BusinessRow[] = [];
  const due = options.now.toISOString();
  for (const region of regions ?? []) {
    const remaining = options.limit - result.length;
    if (remaining <= 0) break;
    const { data, error } = await db
      .from("businesses")
      .select("*")
      .eq("region_code", region.code)
      .eq("is_chain", false)
      .or(`status.eq.new,and(status.in.(audited,lead),next_audit_at.lte.${due})`)
      .order("website", { ascending: true, nullsFirst: false })
      .order("id")
      .limit(remaining);
    assertNoError(error, `Podniky k auditu (${region.code})`);
    result.push(...(data ?? []).slice(0, remaining));
  }
  return result;
}

export interface ProspectFilters {
  region?: string;
  category?: BusinessCategory;
  status?: BusinessStatus;
  noWebsite?: boolean;
  minScore?: number;
  limit: number;
}

/** Seznam podniků pro záložku Klienti (nejvyšší skóre napřed). */
export async function listProspects(
  db: DbClient,
  filters: ProspectFilters,
): Promise<BusinessRow[]> {
  let query = db.from("businesses").select("*").eq("is_chain", false);
  if (filters.region) query = query.eq("region_code", filters.region);
  if (filters.category) query = query.eq("category", filters.category);
  if (filters.status) query = query.eq("status", filters.status);
  else query = query.neq("status", "ignored");
  if (filters.noWebsite) query = query.is("website", null);
  if (filters.minScore !== undefined) query = query.gte("opportunity_score", filters.minScore);
  const { data, error } = await query
    .order("opportunity_score", { ascending: false, nullsFirst: false })
    .order("name")
    .limit(filters.limit);
  assertNoError(error, "Seznam podniků");
  return data ?? [];
}

export interface ProspectDetail {
  business: BusinessRow;
  audit: BusinessAuditRow | null;
}

export async function getProspect(db: DbClient, id: number): Promise<ProspectDetail | null> {
  const { data: business, error } = await db
    .from("businesses")
    .select("*")
    .eq("id", id)
    .maybeSingle();
  assertNoError(error, `Načtení podniku ${id}`);
  if (!business) return null;
  const { data: audits, error: auditError } = await db
    .from("business_audits")
    .select("*")
    .eq("business_id", id)
    .order("created_at", { ascending: false })
    .limit(1);
  assertNoError(auditError, `Audit podniku ${id}`);
  return { business, audit: audits?.[0] ?? null };
}

export async function updateBusinessStatus(
  db: DbClient,
  id: number,
  status: BusinessStatus,
  notes?: string,
): Promise<void> {
  const patch: { status: BusinessStatus; notes?: string } = { status };
  if (notes !== undefined) patch.notes = notes;
  const { error } = await db.from("businesses").update(patch).eq("id", id);
  assertNoError(error, `Změna stavu podniku ${id}`);
}
