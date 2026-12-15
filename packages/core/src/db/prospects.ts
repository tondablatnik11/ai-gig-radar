import { assertNoError, type DbClient } from "./client";
import type { Json, Tables, TablesInsert, TablesUpdate } from "./database.types";
import type {
  AuditCheck,
  BusinessCategory,
  BusinessStatus,
  PageSpeedResult,
  SocialNetwork,
} from "../schemas/prospect";

export {
  BUSINESS_CATEGORIES,
  BUSINESS_STATUSES,
  HANDLED_STATUSES,
  SOCIAL_NETWORKS,
  type BusinessCategory,
  type BusinessStatus,
  type SocialNetwork,
} from "../schemas/prospect";

/**
 * Hledání klientů: kraje, místní podniky a jejich audity.
 * Podniky pocházejí z OpenStreetMap (případně Google Places – trvale jen place_id).
 */

export type ProspectRegionRow = Tables<"prospect_regions">;
export type BusinessRow = Tables<"businesses">;
export type BusinessAuditRow = Tables<"business_audits">;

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

/** Poznámka uživatele k podniku (stav zůstává). */
export async function updateBusinessNotes(db: DbClient, id: number, notes: string): Promise<void> {
  const { error } = await db.from("businesses").update({ notes }).eq("id", id);
  assertNoError(error, `Poznámka k podniku ${id}`);
}

// ---------------------------------------------------------------------------
// Audity
// ---------------------------------------------------------------------------

/** Po kolika dnech se web podniku prověří znovu. */
export const REAUDIT_DAYS = 90;

/** Stavy, které audit smí přepsat na „audited“ (ostatní řeší uživatel). */
const AUDITABLE_STATUSES: BusinessStatus[] = ["new", "audited", "lead"];

export interface AuditInput {
  kind: "website" | "no_website";
  checks: AuditCheck[];
  pagespeed: PageSpeedResult | null;
  /** Text úvodní stránky pro AI (v UI se nezobrazuje) */
  excerpt: string | null;
}

/** Uloží audit podniku a naplánuje další; stav změní jen u podniků, které uživatel neřeší. */
export async function saveAudit(
  db: DbClient,
  businessId: number,
  audit: AuditInput,
  now: Date = new Date(),
): Promise<number> {
  const { data, error } = await db
    .from("business_audits")
    .insert({
      business_id: businessId,
      kind: audit.kind,
      checks: audit.checks as unknown as NonNullable<Json>,
      pagespeed: audit.pagespeed as unknown as Json,
      excerpt: audit.excerpt,
    })
    .select("id")
    .single();
  assertNoError(error, `Uložení auditu podniku ${businessId}`);
  if (!data) throw new Error(`Audit podniku ${businessId} se nepodařilo uložit`);

  const next = new Date(now.getTime() + REAUDIT_DAYS * 86_400_000);
  const { error: dateError } = await db
    .from("businesses")
    .update({ next_audit_at: next.toISOString(), last_audit_at: now.toISOString() })
    .eq("id", businessId);
  assertNoError(dateError, `Plán dalšího auditu podniku ${businessId}`);

  const { error: statusError } = await db
    .from("businesses")
    .update({ status: "audited" })
    .eq("id", businessId)
    .in("status", AUDITABLE_STATUSES);
  assertNoError(statusError, `Stav podniku ${businessId}`);
  return data.id;
}

/** Ruční „Prověřit znovu“: podnik se dostane do příštího běhu auditu. */
export async function requeueProspect(
  db: DbClient,
  id: number,
  now: Date = new Date(),
): Promise<void> {
  const { error } = await db
    .from("businesses")
    .update({ next_audit_at: now.toISOString() })
    .eq("id", id);
  assertNoError(error, `Nový audit podniku ${id}`);
}

// ---------------------------------------------------------------------------
// AI analýza auditů
// ---------------------------------------------------------------------------

/** Od jakého skóre příležitosti se podnik označí jako vhodný k oslovení. */
export const LEAD_SCORE = 70;

export interface AuditForAi {
  auditId: number;
  business: { id: number; name: string; category: string; municipality: string | null };
  kind: "website" | "no_website";
  checks: AuditCheck[];
  pagespeed: PageSpeedResult | null;
  excerpt: string | null;
}

/**
 * Audity čekající na AI: poslední audit každého podniku ve stavu „audited“ bez výstupu AI,
 * z každé domény jen první (pobočky se stejným webem přijdou na řadu v dalších bězích).
 */
export async function listAuditsForAi(db: DbClient, limit: number): Promise<AuditForAi[]> {
  const { data, error } = await db
    .from("business_audits")
    .select(
      "id, business_id, kind, checks, pagespeed, excerpt, business:businesses!inner(id, name, category, municipality, website, status, is_chain)",
    )
    .is("ai_output", null)
    .eq("business.status", "audited")
    .eq("business.is_chain", false)
    .order("created_at", { ascending: false })
    .limit(limit * 4);
  assertNoError(error, "Načtení auditů pro AI");

  const seenBusinesses = new Set<number>();
  const seenDomains = new Set<string>();
  const items: AuditForAi[] = [];
  for (const row of data ?? []) {
    if (items.length >= limit) break;
    const business = row.business as unknown as {
      id: number;
      name: string;
      category: string;
      municipality: string | null;
      website: string | null;
    };
    if (seenBusinesses.has(business.id)) continue;
    seenBusinesses.add(business.id);
    let domain: string | null = null;
    try {
      domain = business.website
        ? new URL(business.website).hostname.replace(/^www\./, "").toLowerCase()
        : null;
    } catch {
      domain = null;
    }
    if (domain) {
      if (seenDomains.has(domain)) continue;
      seenDomains.add(domain);
    }
    items.push({
      auditId: row.id,
      business: {
        id: business.id,
        name: business.name,
        category: business.category,
        municipality: business.municipality,
      },
      kind: row.kind === "no_website" ? "no_website" : "website",
      checks: (Array.isArray(row.checks) ? row.checks : []) as unknown as AuditCheck[],
      pagespeed: (row.pagespeed ?? null) as unknown as PageSpeedResult | null,
      excerpt: row.excerpt,
    });
  }
  return items;
}

/** Výsledek agenta, jak ho ukládá DB vrstva (podmnožina FinalProspect). */
export interface ProspectAnalysisInput {
  opportunity_score: number;
  findings: Array<{ check_id: string; text: string }>;
}

/** Uloží výstup AI k auditu, skóre a hlavní zjištění k podniku; skóre ≥ 70 → lead. */
export async function saveProspectAnalysis(
  db: DbClient,
  auditId: number,
  result: ProspectAnalysisInput,
  meta: { model: string; route: string; promptVersion: string },
  now: Date = new Date(),
): Promise<void> {
  const score = result.opportunity_score;
  const { data, error } = await db
    .from("business_audits")
    .update({
      ai_output: result as unknown as Json,
      opportunity_score: score,
      model: meta.model,
      route: meta.route,
      prompt_version: meta.promptVersion,
      analyzed_at: now.toISOString(),
    })
    .eq("id", auditId)
    .select("business_id")
    .single();
  assertNoError(error, `Uložení AI analýzy auditu ${auditId}`);
  if (!data) throw new Error(`Audit ${auditId} neexistuje`);

  const { error: businessError } = await db
    .from("businesses")
    .update({ opportunity_score: score, top_finding: result.findings[0]?.text ?? null })
    .eq("id", data.business_id);
  assertNoError(businessError, `Skóre podniku ${data.business_id}`);

  if (score >= LEAD_SCORE) {
    const { error: statusError } = await db
      .from("businesses")
      .update({ status: "lead" })
      .eq("id", data.business_id)
      .eq("status", "audited");
    assertNoError(statusError, `Stav podniku ${data.business_id}`);
  }
}
