import { TRIAGE_AGENT } from "../agents/triage";
import {
  insertAgentRun,
  insertAnalysis,
  insertLlmCalls,
  listJobsForAnalysis,
  markPrefiltered,
  recordAnalysisFailure,
  updateJobAfterTriage,
  type QueuedJob,
} from "../db/analysis";
import type { DbClient } from "../db/client";
import type { Json } from "../db/database.types";
import type { RunErrorEntry } from "../db/runs";
import type { AgentConfig } from "../llm/config";
import { AllRoutesFailedError, LlmBudgetExceededError, type LlmCallRecord } from "../llm/router";
import type { Logger } from "../logger";
import type { StoredProfile } from "../db/profile";
import { prefilterJob } from "./prefilter";
import { triageJob, type AgentRunner } from "./triage";

// ---------------------------------------------------------------------------------------
// Běh triáže nad frontou: pre-filtr → sloučená triáž → zápis výsledků.
// Dočasné selhání LLM nechá zakázku pending s backoffem (failed až po 3 pokusech),
// překročený denní limit běh zastaví. Do logu jde jen ID, kódy a čísla – žádný obsah.
// ---------------------------------------------------------------------------------------

export interface TriageRunSummary {
  selected: number;
  prefiltered: number;
  triaged: number;
  retryLater: number;
  failed: number;
  stoppedReason: "done" | "time_budget" | "llm_budget" | "no_capacity" | null;
  tokensIn: number;
  tokensOut: number;
  costUsd: number;
  routes: Record<string, number>;
  errors: RunErrorEntry[];
}

export interface TriageRunOptions {
  runId: number;
  limit: number;
  /** Absolutní čas konce časového rozpočtu (ms). */
  deadline: number;
  maxJobAgeDays: number;
  jobIds?: number[];
  now?: () => number;
}

const sumTokens = (calls: readonly LlmCallRecord[], pick: "tokensIn" | "tokensOut") =>
  calls.reduce((total, call) => total + (call[pick] ?? 0), 0);

export async function runTriage(
  db: DbClient,
  deps: { runner: AgentRunner; profile: StoredProfile; agent: AgentConfig; logger: Logger },
  options: TriageRunOptions,
): Promise<TriageRunSummary> {
  const now = options.now ?? Date.now;
  const log = deps.logger.child({ run_id: options.runId });
  const summary: TriageRunSummary = {
    selected: 0,
    prefiltered: 0,
    triaged: 0,
    retryLater: 0,
    failed: 0,
    stoppedReason: "done",
    tokensIn: 0,
    tokensOut: 0,
    costUsd: 0,
    routes: {},
    errors: [],
  };

  const jobs = await listJobsForAnalysis(db, {
    limit: options.limit,
    now: now(),
    ...(options.jobIds ? { jobIds: options.jobIds } : {}),
  });
  summary.selected = jobs.length;
  log.info({ selected: jobs.length }, "Fronta analýzy načtena");

  for (const job of jobs) {
    if (now() >= options.deadline) {
      summary.stoppedReason = "time_budget";
      log.warn(
        { remaining: jobs.length - jobs.indexOf(job) },
        "Časový rozpočet vyčerpán – zbytek příště",
      );
      break;
    }

    const verdict = prefilterJob(
      {
        title: job.title,
        description: job.description,
        postedAt: job.posted_at,
        duplicateOf: job.duplicate_of,
        locked: job.locked === true,
      },
      deps.profile.data,
      { maxAgeDays: options.maxJobAgeDays, now: now() },
    );
    if (!verdict.pass) {
      await markPrefiltered(db, job.id, verdict.reason);
      summary.prefiltered += 1;
      log.info({ job_id: job.id, code: verdict.code }, "Vyřazeno pre-filtrem");
      continue;
    }

    try {
      await triageOne(db, deps, options, job, summary, log);
    } catch (error) {
      if (error instanceof LlmBudgetExceededError) {
        await persistCalls(db, options.runId, null, error.calls);
        summary.stoppedReason = "llm_budget";
        summary.errors.push({ scope: "llm_budget", message: error.message });
        log.error(
          { job_id: job.id, kind: error.kind },
          "Denní limit LLM překročen – pipeline zastavena",
        );
        break;
      }
      if (error instanceof AllRoutesFailedError && error.calls.length === 0) {
        // Žádné volání neproběhlo (všechny routes vyčerpané / bez klíče) – nejde o chybu
        // poptávky, takže se jí nepočítá pokus. Zbytek fronty doběhne v dalším běhu.
        summary.stoppedReason = "no_capacity";
        log.warn(
          { job_id: job.id, skipped: error.skipped.map((item) => `${item.route}:${item.reason}`) },
          "Žádná route nemá volnou kapacitu – pipeline zastavena",
        );
        break;
      }
      if (error instanceof AllRoutesFailedError) {
        const agentRunId = await insertAgentRun(db, {
          run_id: options.runId,
          job_id: job.id,
          agent: TRIAGE_AGENT,
          input_hash: "-",
          status: "failed",
          error: error.message.slice(0, 500),
        });
        await persistCalls(db, options.runId, agentRunId, error.calls);
        const state = await recordAnalysisFailure(db, job.id, job.analysis_attempts, now());
        if (state.analysis_status === "failed") summary.failed += 1;
        else summary.retryLater += 1;
        summary.errors.push({ scope: "triage", message: `job ${job.id}: všechny routes selhaly` });
        log.warn(
          {
            job_id: job.id,
            attempts: state.analysis_attempts,
            status: state.analysis_status,
            calls: error.calls.map((call) => `${call.route}:${call.status}`),
            skipped: error.skipped.map((item) => `${item.route}:${item.reason}`),
          },
          "Triáž se nepovedla – další pokus později",
        );
        continue;
      }
      throw error;
    }
  }
  return summary;
}

async function persistCalls(
  db: DbClient,
  runId: number,
  agentRunId: number | null,
  calls: readonly LlmCallRecord[],
): Promise<void> {
  if (calls.length > 0) await insertLlmCalls(db, calls, { runId, agentRunId });
}

async function triageOne(
  db: DbClient,
  deps: { runner: AgentRunner; profile: StoredProfile; agent: AgentConfig },
  options: TriageRunOptions,
  job: QueuedJob,
  summary: TriageRunSummary,
  log: Logger,
): Promise<void> {
  const result = await triageJob(
    {
      id: job.id,
      title: job.title,
      description: job.description,
      budgetMin: job.budget_min,
      budgetMax: job.budget_max,
      currency: job.currency,
      budgetType: job.budget_type,
      language: job.language,
      postedAt: job.posted_at,
    },
    {
      runner: deps.runner,
      profile: deps.profile.data,
      agent: deps.agent,
      deadline: options.deadline,
      runId: options.runId,
    },
  );
  const { llm, triage, attractiveness } = result;
  const output = JSON.parse(
    JSON.stringify({ ...triage, budget_source: result.budgetSource, attractiveness }),
  ) as NonNullable<Json>;

  const agentRunId = await insertAgentRun(db, {
    run_id: options.runId,
    job_id: job.id,
    agent: TRIAGE_AGENT,
    model: llm.model,
    route: llm.route,
    prompt_version: result.promptVersion,
    input_hash: result.inputHash,
    output,
    status: "ok",
    tokens_in: llm.tokensIn,
    tokens_out: llm.tokensOut,
    latency_ms: llm.latencyMs,
  });
  await persistCalls(db, options.runId, agentRunId, llm.calls);
  await insertAnalysis(db, {
    job_id: job.id,
    run_id: options.runId,
    stage: "triage",
    agent: TRIAGE_AGENT,
    model: llm.model,
    route: llm.route,
    prompt_version: result.promptVersion,
    profile_version: deps.profile.version,
    feasibility_score: triage.triage_score,
    confidence: Math.round(triage.confidence * 100) / 100,
    estimated_hours_min: triage.estimated_hours.min,
    estimated_hours_likely: triage.estimated_hours.likely,
    estimated_hours_max: triage.estimated_hours.max,
    effective_hourly_rate_czk: attractiveness.effectiveHourlyRateCzk,
    attractiveness: attractiveness.attractiveness,
    category: triage.category,
    verdict: triage.verdict,
    reasoning: triage.reasoning,
    missing_info: triage.missing_info,
    output,
    tokens_in: llm.tokensIn,
    tokens_out: llm.tokensOut,
    cost_usd: llm.costUsd,
    latency_ms: llm.latencyMs,
  });
  await updateJobAfterTriage(db, job.id, {
    triageScore: triage.triage_score,
    category: triage.category,
    language: triage.language || null,
    hoursLikely: triage.estimated_hours.likely,
    attractiveness: attractiveness.attractiveness,
    effectiveRateCzk: attractiveness.effectiveHourlyRateCzk,
    uncertain: triage.confidence < 0.5,
    riskSignals: triage.risk_signals.map((signal) => ({ ...signal, source: "triage" })),
  });

  summary.triaged += 1;
  summary.tokensIn += sumTokens(llm.calls, "tokensIn");
  summary.tokensOut += sumTokens(llm.calls, "tokensOut");
  summary.costUsd += llm.costUsd;
  summary.routes[llm.route] = (summary.routes[llm.route] ?? 0) + 1;
  log.info(
    {
      job_id: job.id,
      route: llm.route,
      score: triage.triage_score,
      verdict: triage.verdict,
      attractiveness: attractiveness.attractiveness,
      injection: triage.injection_detected,
      repaired: llm.repaired,
      latency_ms: llm.latencyMs,
    },
    "Triáž hotová",
  );
}
