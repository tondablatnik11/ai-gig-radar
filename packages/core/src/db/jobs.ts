import type { JobStatus, NormalizedJob } from "../schemas/job";
import { contentHash, normalizeSearchQuery } from "../text";
import { assertNoError, chunk, type DbClient } from "./client";
import type { Json, Tables, TablesInsert } from "./database.types";

export type JobRow = Tables<"jobs">;

/** Poptávka připravená k zápisu: řádek pro DB + hash obsahu. */
export interface PreparedJob {
  externalId: string;
  hash: string;
  row: TablesInsert<"jobs">;
}

/** Převod normalizované poptávky na řádek tabulky jobs. */
export function prepareJob(sourceId: number, job: NormalizedJob): PreparedJob {
  const hash = contentHash(job.title, job.description);
  return {
    externalId: job.externalId,
    hash,
    row: {
      source_id: sourceId,
      external_id: job.externalId,
      url: job.url,
      title: job.title,
      description: job.description,
      budget_min: job.budgetMin,
      budget_max: job.budgetMax,
      currency: job.currency,
      budget_type: job.budgetType,
      language: job.language,
      posted_at: job.postedAt,
      bids_count: job.bidsCount,
      content_hash: hash,
      // JSON round-trip zaručí, že v raw nezůstane nic neserializovatelného
      raw: JSON.parse(JSON.stringify(job.raw)) as NonNullable<Json>,
    },
  };
}

export interface UpsertPlan {
  toInsert: PreparedJob[];
  toUpdate: PreparedJob[];
  unchanged: number;
  /** Kolik položek se v dávce opakovalo se stejným externalId (bere se poslední). */
  repeatedInBatch: number;
}

/**
 * Rozdělí příchozí poptávky na nové, změněné a beze změny.
 * `existing` mapuje external_id → content_hash již uložených poptávek téhož zdroje.
 */
export function planJobUpsert(
  incoming: readonly PreparedJob[],
  existing: ReadonlyMap<string, string>,
): UpsertPlan {
  const latest = new Map<string, PreparedJob>();
  for (const job of incoming) latest.set(job.externalId, job);

  const plan: UpsertPlan = {
    toInsert: [],
    toUpdate: [],
    unchanged: 0,
    repeatedInBatch: incoming.length - latest.size,
  };
  for (const job of latest.values()) {
    const storedHash = existing.get(job.externalId);
    if (storedHash === undefined) plan.toInsert.push(job);
    else if (storedHash !== job.hash) plan.toUpdate.push(job);
    else plan.unchanged += 1;
  }
  return plan;
}

export interface HashRow {
  id: number;
  content_hash: string;
  duplicate_of: number | null;
}

/**
 * Detekce cross-postu: poptávky se stejným content_hash ukazují na nejstarší z nich
 * (nejnižší id). Vrací jen řádky z `touchedIds`, kterým je potřeba duplicate_of změnit.
 */
export function findCrossPostDuplicates(
  rows: readonly HashRow[],
  touchedIds: ReadonlySet<number>,
): { id: number; duplicateOf: number | null }[] {
  const canonical = new Map<string, number>();
  for (const row of rows) {
    const current = canonical.get(row.content_hash);
    if (current === undefined || row.id < current) canonical.set(row.content_hash, row.id);
  }
  const changes: { id: number; duplicateOf: number | null }[] = [];
  for (const row of rows) {
    if (!touchedIds.has(row.id)) continue;
    const canon = canonical.get(row.content_hash);
    const target = canon === undefined || canon === row.id ? null : canon;
    if (row.duplicate_of !== target) changes.push({ id: row.id, duplicateOf: target });
  }
  return changes;
}

export interface UpsertJobsResult {
  found: number;
  inserted: number;
  updated: number;
  unchanged: number;
  repeatedInBatch: number;
  duplicatesMarked: number;
  insertedIds: number[];
}

const LOOKUP_CHUNK = 100;
const WRITE_CHUNK = 200;

/**
 * Uloží poptávky jednoho zdroje: nové vloží, změněné aktualizuje (a vrátí do fronty AI),
 * nezměněné přeskočí. Nakonec označí cross-post duplicity napříč zdroji.
 */
export async function upsertJobs(
  db: DbClient,
  sourceId: number,
  jobs: readonly NormalizedJob[],
): Promise<UpsertJobsResult> {
  const prepared = jobs.map((job) => prepareJob(sourceId, job));

  // 1) Co už v DB je (podle external_id v rámci zdroje)
  const existing = new Map<string, string>();
  const externalIds = [...new Set(prepared.map((job) => job.externalId))];
  for (const ids of chunk(externalIds, LOOKUP_CHUNK)) {
    const { data, error } = await db
      .from("jobs")
      .select("external_id, content_hash")
      .eq("source_id", sourceId)
      .in("external_id", ids);
    assertNoError(error, "Načtení existujících poptávek");
    for (const row of data ?? []) existing.set(row.external_id, row.content_hash);
  }

  const plan = planJobUpsert(prepared, existing);
  const touchedIds = new Set<number>();
  const insertedIds: number[] = [];

  // 2) Nové poptávky
  for (const batch of chunk(plan.toInsert, WRITE_CHUNK)) {
    const { data, error } = await db
      .from("jobs")
      .insert(batch.map((job) => job.row))
      .select("id");
    assertNoError(error, "Vložení nových poptávek");
    for (const row of data ?? []) {
      insertedIds.push(row.id);
      touchedIds.add(row.id);
    }
  }

  // 3) Změněný obsah: přepsat texty a vrátit do fronty AI; CRM stav zůstává
  for (const batch of chunk(plan.toUpdate, WRITE_CHUNK)) {
    const rows = batch.map((job) => ({
      ...job.row,
      analysis_status: "pending",
      prefilter_reason: null,
      duplicate_of: null,
    }));
    const { data, error } = await db
      .from("jobs")
      .upsert(rows, { onConflict: "source_id,external_id" })
      .select("id");
    assertNoError(error, "Aktualizace změněných poptávek");
    for (const row of data ?? []) touchedIds.add(row.id);
  }

  // 4) Cross-post duplicity (stejný obsah na jiném portálu nebo pod jiným ID)
  let duplicatesMarked = 0;
  if (touchedIds.size > 0) {
    const hashes = [...new Set([...plan.toInsert, ...plan.toUpdate].map((job) => job.hash))];
    const hashRows: HashRow[] = [];
    for (const batch of chunk(hashes, LOOKUP_CHUNK)) {
      const { data, error } = await db
        .from("jobs")
        .select("id, content_hash, duplicate_of")
        .in("content_hash", batch);
      assertNoError(error, "Načtení poptávek se stejným obsahem");
      hashRows.push(...(data ?? []));
    }
    const changes = findCrossPostDuplicates(hashRows, touchedIds);
    const byTarget = new Map<number | null, number[]>();
    for (const change of changes) {
      const ids = byTarget.get(change.duplicateOf) ?? [];
      ids.push(change.id);
      byTarget.set(change.duplicateOf, ids);
    }
    for (const [target, ids] of byTarget) {
      const { error } = await db.from("jobs").update({ duplicate_of: target }).in("id", ids);
      assertNoError(error, "Označení duplicit");
      if (target !== null) duplicatesMarked += ids.length;
    }
  }

  return {
    found: jobs.length,
    inserted: plan.toInsert.length,
    updated: plan.toUpdate.length,
    unchanged: plan.unchanged,
    repeatedInBatch: plan.repeatedInBatch,
    duplicatesMarked,
    insertedIds,
  };
}

// ---------------------------------------------------------------------------------------
// Čtení pro UI (běží s RLS pod session uživatele)
// ---------------------------------------------------------------------------------------

export interface JobListFilters {
  q?: string | undefined;
  status?: JobStatus | undefined;
  sourceSlug?: string | undefined;
  /** Zobrazit i cross-post duplicity (výchozí: skryté). */
  includeDuplicates?: boolean | undefined;
  /** Řazení: nejnovější (výchozí) nebo nejvyšší skóre. */
  sort?: "recent" | "score" | undefined;
  limit?: number | undefined;
  offset?: number | undefined;
}

export const JOB_LIST_PAGE_SIZE = 50;

export async function listJobs(db: DbClient, filters: JobListFilters = {}) {
  const limit = Math.min(Math.max(filters.limit ?? JOB_LIST_PAGE_SIZE, 1), 200);
  const offset = Math.max(filters.offset ?? 0, 0);

  let query = db
    .from("jobs")
    .select(
      "id, title, url, budget_min, budget_max, currency, budget_type, language, posted_at, fetched_at, status, analysis_status, triage_score, final_score, duplicate_of, bids_count, source:sources!inner(slug, name)",
      { count: "exact" },
    )
    .range(offset, offset + limit - 1);

  if (filters.sort === "score") {
    // Finální skóre má přednost; do fáze 2b ho většina poptávek nemá, proto pak triáž
    query = query
      .order("final_score", { ascending: false, nullsFirst: false })
      .order("triage_score", { ascending: false, nullsFirst: false });
  }
  query = query
    .order("posted_at", { ascending: false, nullsFirst: false })
    .order("id", { ascending: false });

  if (filters.status) query = query.eq("status", filters.status);
  if (filters.sourceSlug) query = query.eq("source.slug", filters.sourceSlug);
  if (!filters.includeDuplicates) query = query.is("duplicate_of", null);
  const q = filters.q ? normalizeSearchQuery(filters.q) : "";
  if (q) query = query.textSearch("search", q, { config: "simple", type: "websearch" });

  const { data, error, count } = await query;
  assertNoError(error, "Načtení seznamu poptávek");
  return { jobs: data ?? [], total: count ?? 0, limit, offset };
}

export interface JobStats {
  /** Viditelné poptávky (bez duplicit). */
  total: number;
  /** Stažené za posledních 24 hodin. */
  last24h: number;
  /** Skóre (finální, jinak triáž) alespoň na prahu. */
  strong: number;
  /** Čekají na AI triáž. */
  pending: number;
}

/** Čísla pro souhrnný pás nad seznamem poptávek (4 dotazy jen na počet). */
export async function getJobStats(db: DbClient, strongThreshold: number): Promise<JobStats> {
  const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const base = () =>
    db.from("jobs").select("id", { count: "exact", head: true }).is("duplicate_of", null);
  const [total, last24h, strong, pending] = await Promise.all([
    base(),
    base().gte("fetched_at", since),
    base().or(
      `final_score.gte.${strongThreshold},and(final_score.is.null,triage_score.gte.${strongThreshold})`,
    ),
    base().eq("analysis_status", "pending"),
  ]);
  for (const result of [total, last24h, strong, pending]) {
    assertNoError(result.error, "Souhrn poptávek");
  }
  return {
    total: total.count ?? 0,
    last24h: last24h.count ?? 0,
    strong: strong.count ?? 0,
    pending: pending.count ?? 0,
  };
}

export type JobListItem = Awaited<ReturnType<typeof listJobs>>["jobs"][number];

export async function getJob(db: DbClient, id: number) {
  const { data, error } = await db
    .from("jobs")
    .select(
      "id, external_id, url, title, description, budget_min, budget_max, currency, budget_type, language, posted_at, fetched_at, status, analysis_status, prefilter_reason, duplicate_of, triage_score, final_score, uncertain, category, bids_count, notes, created_at, updated_at, source:sources(slug, name, type), events:pipeline_events(id, from_status, to_status, note, created_at)",
    )
    .eq("id", id)
    // u aliasovaného embedu se řadí podle aliasu (events.order=created_at)
    .order("created_at", { referencedTable: "events", ascending: true })
    .maybeSingle();
  assertNoError(error, "Načtení detailu poptávky");
  return data;
}

export type JobDetail = NonNullable<Awaited<ReturnType<typeof getJob>>>;

/** Změna CRM stavu přes RPC (trigger zapíše historii i s poznámkou). */
export async function changeJobStatus(
  db: DbClient,
  jobId: number,
  status: JobStatus,
  note?: string,
): Promise<void> {
  const { error } = await db.rpc("change_job_status", {
    p_job_id: jobId,
    p_status: status,
    ...(note ? { p_note: note } : {}),
  });
  assertNoError(error, "Změna stavu poptávky");
}
