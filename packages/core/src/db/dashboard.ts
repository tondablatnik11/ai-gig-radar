import type { JobStatus } from "../schemas/job";
import { JOB_STATUSES } from "../schemas/job";
import { assertNoError, type DbClient } from "./client";

// Dotazy pro stránky Přehled, Pipeline a Zdroje. Agregace v kódu nad úzkým výběrem
// sloupců – pro jednoho uživatele (stovky až nízké tisíce poptávek) to stačí.

const DAY_MS = 24 * 60 * 60 * 1000;

export interface DailyCount {
  /** YYYY-MM-DD (UTC) */
  day: string;
  count: number;
}

export interface OverviewData {
  statusCounts: Record<JobStatus, number>;
  /** Nově stažené poptávky po dnech (posledních `days` dní, včetně dneška). */
  daily: DailyCount[];
  /** Histogram skóre po 5 bodech: index 0 = 0–4 … index 19 = 95–100 (práh 85 = hranice koše). */
  scoreBins: number[];
  /** Poptávky bez skóre (čekají na AI nebo vyřazené pre-filtrem). */
  unscored: number;
  bySource: Array<{ slug: string; name: string; count: number; strong: number }>;
}

/** Souhrn pro Přehled: stavy, příliv po dnech, rozdělení skóre, zdroje. */
export async function getOverview(
  db: DbClient,
  options: { days?: number; strongThreshold: number; now?: number },
): Promise<OverviewData> {
  const days = options.days ?? 14;
  const now = options.now ?? Date.now();
  const pageSize = 1000;
  const rows: Array<{
    status: string;
    fetched_at: string;
    triage_score: number | null;
    final_score: number | null;
    source: { slug: string; name: string } | null;
  }> = [];
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await db
      .from("jobs")
      .select("status, fetched_at, triage_score, final_score, source:sources(slug, name)")
      .is("duplicate_of", null)
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    assertNoError(error, "Načtení přehledu");
    rows.push(...(data ?? []));
    if (!data || data.length < pageSize) break;
  }

  const statusCounts = Object.fromEntries(JOB_STATUSES.map((s) => [s, 0])) as Record<
    JobStatus,
    number
  >;
  const startDay = new Date(now - (days - 1) * DAY_MS).toISOString().slice(0, 10);
  const dailyMap = new Map<string, number>();
  for (let i = 0; i < days; i += 1) {
    dailyMap.set(new Date(now - (days - 1 - i) * DAY_MS).toISOString().slice(0, 10), 0);
  }
  const scoreBins = Array.from({ length: 20 }, () => 0);
  let unscored = 0;
  const sources = new Map<string, { slug: string; name: string; count: number; strong: number }>();

  for (const row of rows) {
    if (row.status in statusCounts) statusCounts[row.status as JobStatus] += 1;
    const day = row.fetched_at.slice(0, 10);
    if (day >= startDay && dailyMap.has(day)) dailyMap.set(day, (dailyMap.get(day) ?? 0) + 1);
    const score = row.final_score ?? row.triage_score;
    if (score === null) unscored += 1;
    else {
      const bin = Math.min(Math.floor(score / 5), 19);
      scoreBins[bin] = (scoreBins[bin] ?? 0) + 1;
    }
    const slug = row.source?.slug ?? "neznamy";
    const entry = sources.get(slug) ?? {
      slug,
      name: row.source?.name ?? "Neznámý zdroj",
      count: 0,
      strong: 0,
    };
    entry.count += 1;
    if (score !== null && score >= options.strongThreshold) entry.strong += 1;
    sources.set(slug, entry);
  }

  return {
    statusCounts,
    daily: [...dailyMap.entries()].map(([day, count]) => ({ day, count })),
    scoreBins,
    unscored,
    bySource: [...sources.values()].sort((a, b) => b.count - a.count),
  };
}

/** Poptávky pro kanban: vše mimo archiv, seřazené podle skóre. */
export async function listPipelineJobs(db: DbClient, limitPerStatus = 40) {
  const statuses: JobStatus[] = ["new", "contacted", "negotiating", "won", "lost"];
  const results = await Promise.all(
    statuses.map(async (status) => {
      const { data, error, count } = await db
        .from("jobs")
        .select(
          "id, title, status, triage_score, final_score, analysis_status, budget_min, budget_max, currency, budget_type, posted_at, fetched_at, source:sources!inner(slug, name)",
          { count: "exact" },
        )
        .eq("status", status)
        .is("duplicate_of", null)
        .order("final_score", { ascending: false, nullsFirst: false })
        .order("triage_score", { ascending: false, nullsFirst: false })
        .order("id", { ascending: false })
        .limit(limitPerStatus);
      assertNoError(error, "Načtení pipeline");
      return { status, jobs: data ?? [], total: count ?? 0 };
    }),
  );
  return results;
}

export type PipelineColumn = Awaited<ReturnType<typeof listPipelineJobs>>[number];

/** Zdroje s počtem poptávek (pro stránku Zdroje). */
export async function listSourcesWithStats(db: DbClient, strongThreshold: number) {
  const { data: sources, error } = await db.from("sources").select("*").order("name");
  assertNoError(error, "Načtení zdrojů");
  const since = new Date(Date.now() - 7 * DAY_MS).toISOString();
  return Promise.all(
    (sources ?? []).map(async (source) => {
      const base = () =>
        db
          .from("jobs")
          .select("id", { count: "exact", head: true })
          .eq("source_id", source.id)
          .is("duplicate_of", null);
      const [total, week, strong] = await Promise.all([
        base(),
        base().gte("fetched_at", since),
        base().or(
          `final_score.gte.${strongThreshold},and(final_score.is.null,triage_score.gte.${strongThreshold})`,
        ),
      ]);
      for (const result of [total, week, strong]) assertNoError(result.error, "Počty zdroje");
      return {
        ...source,
        jobsTotal: total.count ?? 0,
        jobsWeek: week.count ?? 0,
        jobsStrong: strong.count ?? 0,
      };
    }),
  );
}

export type SourceWithStats = Awaited<ReturnType<typeof listSourcesWithStats>>[number];

/** Zapne / vypne zdroj (vypnutý se v hodinovém běhu přeskočí). */
export async function setSourceEnabled(db: DbClient, sourceId: number, enabled: boolean) {
  const { error } = await db.from("sources").update({ enabled }).eq("id", sourceId);
  assertNoError(error, "Změna zdroje");
}

/** Dnešní volání LLM po routách (stránka Běhy). */
export async function getLlmUsageSummary(db: DbClient, now = Date.now()) {
  const since = `${new Date(now).toISOString().slice(0, 10)}T00:00:00Z`;
  const { data, error } = await db
    .from("llm_calls")
    .select("route, model, status, tokens_in, tokens_out, latency_ms")
    .gte("created_at", since)
    .limit(5000);
  assertNoError(error, "Načtení spotřeby LLM");
  const byRoute = new Map<
    string,
    { route: string; model: string; ok: number; failed: number; tokens: number; latency: number[] }
  >();
  for (const row of data ?? []) {
    const entry = byRoute.get(row.route) ?? {
      route: row.route,
      model: row.model,
      ok: 0,
      failed: 0,
      tokens: 0,
      latency: [],
    };
    if (row.status === "ok") entry.ok += 1;
    else entry.failed += 1;
    entry.tokens += (row.tokens_in ?? 0) + (row.tokens_out ?? 0);
    if (row.latency_ms !== null) entry.latency.push(row.latency_ms);
    byRoute.set(row.route, entry);
  }
  return [...byRoute.values()]
    .map(({ latency, ...rest }) => ({
      ...rest,
      avgLatencyMs: latency.length
        ? Math.round(latency.reduce((a, b) => a + b, 0) / latency.length)
        : null,
    }))
    .sort((a, b) => b.ok + b.failed - (a.ok + a.failed));
}

/** Vrátí poptávku do fronty AI (nové vyhodnocení aktuálním promptem při příštím běhu). */
export async function requeueJobAnalysis(db: DbClient, jobId: number) {
  const { error } = await db
    .from("jobs")
    .update({ analysis_status: "pending", analysis_attempts: 0, next_retry_at: null })
    .eq("id", jobId);
  assertNoError(error, "Zařazení k novému vyhodnocení");
}
