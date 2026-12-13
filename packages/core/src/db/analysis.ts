import type { LlmCallRecord } from "../llm/router";
import type { TodayLlmUsage } from "../llm/runtime";
import { assertNoError, chunk, type DbClient } from "./client";
import type { Json, Tables, TablesInsert } from "./database.types";

// ---------------------------------------------------------------------------------------
// Fronta AI analýzy, zápis výsledků (agent_runs, llm_calls, analyses) a retry s backoffem.
// ---------------------------------------------------------------------------------------

/** Po kolika neúspěšných pokusech se zakázka vzdá (analysis_status = failed). */
export const MAX_ANALYSIS_ATTEMPTS = 3;

/** Backoff po n-tém neúspěchu: 15 min, 60 min (pak failed). */
export function retryDelayMs(attempt: number): number {
  return 15 * 60_000 * 4 ** Math.max(0, attempt - 1);
}

/** Další stav po dočasném selhání (kvóty, 429 na všech routes, timeout, síť). */
export function nextRetryState(previousAttempts: number, now: number) {
  const attempts = previousAttempts + 1;
  if (attempts >= MAX_ANALYSIS_ATTEMPTS) {
    return { analysis_attempts: attempts, analysis_status: "failed", next_retry_at: null };
  }
  return {
    analysis_attempts: attempts,
    analysis_status: "pending",
    next_retry_at: new Date(now + retryDelayMs(attempts)).toISOString(),
  };
}

export type QueuedJob = Pick<
  Tables<"jobs">,
  | "id"
  | "title"
  | "description"
  | "budget_min"
  | "budget_max"
  | "currency"
  | "budget_type"
  | "language"
  | "posted_at"
  | "duplicate_of"
  | "analysis_attempts"
> & { locked: Json | null };

/** Pending zakázky, u kterých už uplynul backoff; nejstarší první. */
export async function listJobsForAnalysis(
  db: DbClient,
  options: { limit: number; now: number; jobIds?: number[] },
): Promise<QueuedJob[]> {
  let query = db
    .from("jobs")
    .select(
      "id, title, description, budget_min, budget_max, currency, budget_type, language, posted_at, duplicate_of, analysis_attempts, locked:raw->locked",
    )
    .eq("analysis_status", "pending")
    .or(`next_retry_at.is.null,next_retry_at.lte.${new Date(options.now).toISOString()}`)
    .order("fetched_at", { ascending: true })
    .limit(options.limit);
  if (options.jobIds && options.jobIds.length > 0) query = query.in("id", options.jobIds);
  const { data, error } = await query;
  assertNoError(error, "Načtení fronty analýzy");
  return data ?? [];
}

export async function markPrefiltered(db: DbClient, jobId: number, reason: string): Promise<void> {
  const { error } = await db
    .from("jobs")
    .update({ analysis_status: "prefiltered", prefilter_reason: reason, next_retry_at: null })
    .eq("id", jobId);
  assertNoError(error, "Uložení výsledku pre-filtru");
}

export async function recordAnalysisFailure(
  db: DbClient,
  jobId: number,
  previousAttempts: number,
  now: number,
): Promise<ReturnType<typeof nextRetryState>> {
  const state = nextRetryState(previousAttempts, now);
  const { error } = await db.from("jobs").update(state).eq("id", jobId);
  assertNoError(error, "Uložení neúspěšného pokusu");
  return state;
}

export async function insertAgentRun(
  db: DbClient,
  row: TablesInsert<"agent_runs">,
): Promise<number> {
  const { data, error } = await db.from("agent_runs").insert(row).select("id").single();
  assertNoError(error, "Zápis agent_runs");
  if (!data) throw new Error("agent_runs nevrátil id");
  return data.id;
}

export async function insertLlmCalls(
  db: DbClient,
  calls: readonly LlmCallRecord[],
  link: { runId: number | null; agentRunId: number | null },
): Promise<void> {
  for (const batch of chunk([...calls], 200)) {
    const { error } = await db.from("llm_calls").insert(
      batch.map((call) => ({
        run_id: link.runId,
        agent_run_id: link.agentRunId,
        agent: call.agent,
        route: call.route,
        provider: call.provider,
        model: call.model,
        status: call.status,
        http_status: call.httpStatus,
        error: call.error,
        tokens_in: call.tokensIn,
        tokens_out: call.tokensOut,
        cached_tokens: call.cachedTokens,
        latency_ms: call.latencyMs,
        cost_usd: call.costUsd,
        created_at: call.createdAt,
      })),
    );
    assertNoError(error, "Zápis llm_calls");
  }
}

export async function insertAnalysis(db: DbClient, row: TablesInsert<"analyses">): Promise<number> {
  const { data, error } = await db.from("analyses").insert(row).select("id").single();
  assertNoError(error, "Zápis analyses");
  if (!data) throw new Error("analyses nevrátil id");
  return data.id;
}

export async function updateJobAfterTriage(
  db: DbClient,
  jobId: number,
  patch: {
    triageScore: number;
    category: string;
    language: string | null;
    hoursLikely: number;
    attractiveness: string;
    effectiveRateCzk: number | null;
    uncertain: boolean;
    riskSignals: NonNullable<Json>;
  },
): Promise<void> {
  const { error } = await db
    .from("jobs")
    .update({
      analysis_status: "triaged",
      triage_score: patch.triageScore,
      category: patch.category,
      estimated_hours_likely: patch.hoursLikely,
      attractiveness: patch.attractiveness,
      effective_hourly_rate_czk: patch.effectiveRateCzk,
      uncertain: patch.uncertain,
      risk_signals: patch.riskSignals,
      next_retry_at: null,
      ...(patch.language ? { language: patch.language } : {}),
    })
    .eq("id", jobId);
  assertNoError(error, "Uložení výsledku triáže");
}

/**
 * Dnešní (UTC) spotřeba LLM z llm_calls – pro denní kvóty a pojistku napříč běhy.
 * Záznamy rate_limited se do kvót nepočítají (provider požadavek nepřijal).
 */
export async function loadTodayLlmUsage(
  db: DbClient,
  now: number = Date.now(),
): Promise<TodayLlmUsage> {
  const since = `${new Date(now).toISOString().slice(0, 10)}T00:00:00Z`;
  const usage: TodayLlmUsage = { byRoute: new Map(), requests: 0, costUsd: 0 };
  const pageSize = 1000;
  for (let from = 0; ; from += pageSize) {
    const { data, error } = await db
      .from("llm_calls")
      .select("route, provider, status, tokens_in, tokens_out, cost_usd")
      .gte("created_at", since)
      .order("id", { ascending: true })
      .range(from, from + pageSize - 1);
    assertNoError(error, "Načtení dnešní spotřeby LLM");
    for (const row of data ?? []) {
      usage.requests += 1;
      usage.costUsd += Number(row.cost_usd);
      if (row.status === "rate_limited") continue;
      const entry = usage.byRoute.get(row.route) ?? {
        provider: row.provider,
        requests: 0,
        tokens: 0,
      };
      entry.requests += 1;
      entry.tokens += (row.tokens_in ?? 0) + (row.tokens_out ?? 0);
      usage.byRoute.set(row.route, entry);
    }
    if (!data || data.length < pageSize) break;
  }
  return usage;
}

export type LatestAnalysis = Pick<
  Tables<"analyses">,
  | "id"
  | "stage"
  | "agent"
  | "model"
  | "route"
  | "prompt_version"
  | "feasibility_score"
  | "confidence"
  | "verdict"
  | "reasoning"
  | "missing_info"
  | "estimated_hours_min"
  | "estimated_hours_likely"
  | "estimated_hours_max"
  | "effective_hourly_rate_czk"
  | "attractiveness"
  | "category"
  | "output"
  | "created_at"
>;

/** Poslední AI analýza poptávky (full má přednost před triáží, pak nejnovější). */
export async function getLatestAnalysis(
  db: DbClient,
  jobId: number,
): Promise<LatestAnalysis | null> {
  const { data, error } = await db
    .from("analyses")
    .select(
      "id, stage, agent, model, route, prompt_version, feasibility_score, confidence, verdict, reasoning, missing_info, estimated_hours_min, estimated_hours_likely, estimated_hours_max, effective_hourly_rate_czk, attractiveness, category, output, created_at",
    )
    .eq("job_id", jobId)
    .order("stage", { ascending: true })
    .order("created_at", { ascending: false })
    .limit(1);
  assertNoError(error, "Načtení AI analýzy");
  return data?.[0] ?? null;
}
