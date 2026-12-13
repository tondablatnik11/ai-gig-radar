/**
 * Eval sloučené triáže nad eval/cases.json – srovnání modelů (routes).
 *
 *   pnpm eval                                   routes z řetězu agenta triage, které mají klíč
 *   pnpm eval --models=gemini_lite,groq_oss     vybrané routes
 *   pnpm eval --models=all                      všechny routes s klíčem (pomalé, pálí kvóty)
 *   pnpm eval --limit=10 --no-cache
 *
 * Každý případ běží na každé route zvlášť (bez fallbacku). Odpovědi se cachují podle
 * hashe vstupu + modelu v eval-results/.cache/, takže opakovaný eval kvóty nepálí.
 * Výstup: tabulka P/R/F1 (práh DISPLAY 85, recall i při 75), confusion matrix, validní
 * JSON %, latence, chyby a seznam špatně zařazených případů → eval-results/<datum>-<prompt>.json
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createHash } from "node:crypto";
import { buildTriagePrompt, TRIAGE_AGENT } from "@gig-radar/core/agents";
import { createServiceClient, insertLlmCalls, loadTodayLlmUsage } from "@gig-radar/core/db";
import { ServerEnvSchema, parseEnv } from "@gig-radar/core/env";
import {
  classificationMetrics,
  confusionMatrix,
  EvalCasesFileSchema,
  type EvalCase,
} from "@gig-radar/core/eval";
import {
  AllRoutesFailedError,
  createLlmRuntime,
  getAgentConfig,
  type LlmCallRecord,
} from "@gig-radar/core/llm";
import { createLogger } from "@gig-radar/core/logger";
import { triageJob } from "@gig-radar/core/pipeline";
import { DEFAULT_PROFILE } from "@gig-radar/core/profile";
import { loadLocalEnv, REPO_ROOT } from "./lib/local-env";

loadLocalEnv();
const log = createLogger("eval");

interface CaseResult {
  slug: string;
  expected: EvalCase["expected"];
  score: number | null;
  modelScore: number | null;
  verdict: string | null;
  status: "ok" | "error";
  error: string | null;
  repaired: boolean;
  latencyMs: number | null;
  cached: boolean;
}

const CACHE_DIR = join(REPO_ROOT, "eval-results", ".cache");

function cacheKey(parts: string[]): string {
  return createHash("sha256").update(parts.join("\u0000")).digest("hex").slice(0, 32);
}

function percentile(values: number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  return sorted[Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)] ?? null;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      models: { type: "string" },
      limit: { type: "string" },
      "no-cache": { type: "boolean", default: false },
      threshold: { type: "string", default: "85" },
      "recall-threshold": { type: "string", default: "75" },
    },
  });
  const threshold = Number(values.threshold);
  const recallThreshold = Number(values["recall-threshold"]);

  const file = EvalCasesFileSchema.parse(
    JSON.parse(readFileSync(join(REPO_ROOT, "eval", "cases.json"), "utf8")),
  );
  const cases = values.limit ? file.cases.slice(0, Number(values.limit)) : file.cases;

  // Denní kvóty: když je k dispozici DB, započítá se dnešní spotřeba a eval do ní zapíše
  let db: ReturnType<typeof createServiceClient> | null = null;
  let today;
  try {
    const env = parseEnv(ServerEnvSchema);
    db = createServiceClient(env);
    today = await loadTodayLlmUsage(db);
  } catch (error) {
    log.warn(
      { err: error instanceof Error ? error.message : String(error) },
      "Eval běží bez DB (kvóty jen v paměti)",
    );
  }
  const runtime = createLlmRuntime({
    env: process.env,
    logger: log,
    maxRequestsPerDay: Number(process.env.DAILY_LLM_REQUEST_BUDGET ?? 2000),
    maxCostUsdPerDay: Number(process.env.DAILY_LLM_BUDGET_USD ?? 0),
    ...(today ? { today } : {}),
  });
  const agent = getAgentConfig(runtime.agents, TRIAGE_AGENT);
  const requested =
    values.models === "all"
      ? runtime.registry.list().map((route) => route.id)
      : (values.models?.split(",").map((value) => value.trim()) ?? [...agent.chain]);
  const routes = requested.filter((id) => {
    if (!runtime.registry.has(id)) {
      log.warn({ route: id }, "Neznámá route – přeskočeno");
      return false;
    }
    const route = runtime.registry.get(id);
    if (!route.available)
      log.warn({ route: id, reason: route.unavailableReason }, "Route nemá klíč");
    return route.available;
  });
  if (routes.length === 0) {
    console.error(
      "Žádná route s klíčem. Doplňte klíče do .env.local (stejné názvy jako ve stocks) a spusťte pnpm llm:probe.",
    );
    process.exit(1);
  }
  mkdirSync(CACHE_DIR, { recursive: true });

  const allCalls: LlmCallRecord[] = [];
  let promptVersion = "";

  // Routes paralelně (různé kvóty), případy na jedné route postupně
  const perRoute = await Promise.all(
    routes.map(async (routeId) => {
      const route = runtime.registry.get(routeId);
      const results: CaseResult[] = [];
      for (const item of cases) {
        const job = { ...item.job, postedAt: null };
        const prompt = buildTriagePrompt(job, DEFAULT_PROFILE);
        promptVersion = prompt.promptVersion;
        const key = cacheKey([prompt.inputHash, route.id, route.model]);
        const cachePath = join(CACHE_DIR, `${key}.json`);
        if (!values["no-cache"] && existsSync(cachePath)) {
          const cached = JSON.parse(readFileSync(cachePath, "utf8")) as CaseResult;
          results.push({ ...cached, slug: item.slug, expected: item.expected, cached: true });
          continue;
        }
        try {
          const result = await triageJob(job, {
            runner: runtime.router,
            profile: DEFAULT_PROFILE,
            agent,
            chain: [route.id],
          });
          allCalls.push(...result.llm.calls);
          const row: CaseResult = {
            slug: item.slug,
            expected: item.expected,
            score: result.triage.triage_score,
            modelScore: result.triage.model_score,
            verdict: result.triage.verdict,
            status: "ok",
            error: null,
            repaired: result.llm.repaired,
            latencyMs: result.llm.latencyMs,
            cached: false,
          };
          writeFileSync(cachePath, `${JSON.stringify(row)}\n`);
          results.push(row);
        } catch (error) {
          const calls = error instanceof AllRoutesFailedError ? error.calls : [];
          allCalls.push(...calls);
          const last = calls.at(-1);
          results.push({
            slug: item.slug,
            expected: item.expected,
            score: null,
            modelScore: null,
            verdict: null,
            status: "error",
            error: last
              ? `${last.status}${last.httpStatus ? ` ${last.httpStatus}` : ""}`
              : "skipped",
            repaired: false,
            latencyMs: last?.latencyMs ?? null,
            cached: false,
          });
        }
        log.info(
          { route: route.id, case: item.slug, status: results.at(-1)?.status },
          "Eval případ",
        );
      }
      return { route: route.id, model: route.model, provider: route.providerId, results };
    }),
  );

  if (db && allCalls.length > 0) {
    try {
      await insertLlmCalls(db, allCalls, { runId: null, agentRunId: null });
    } catch (error) {
      log.warn(
        { err: error instanceof Error ? error.message : String(error) },
        "llm_calls se neuložily",
      );
    }
  }

  const summary = perRoute.map(({ route, model, provider, results }) => {
    const predictions = results.map((row) => ({ expected: row.expected, score: row.score }));
    const matrix = confusionMatrix(predictions, threshold);
    const metrics = classificationMetrics(matrix);
    const recallLow = classificationMetrics(confusionMatrix(predictions, recallThreshold)).recall;
    const ok = results.filter((row) => row.status === "ok");
    const fresh = ok.filter((row) => !row.cached && row.latencyMs !== null);
    const latencies = fresh.map((row) => row.latencyMs as number);
    const misclassified = ok
      .filter((row) => (row.score as number) >= threshold !== (row.expected === "suitable"))
      .map((row) => ({ slug: row.slug, expected: row.expected, score: row.score }));
    const injectionCases = new Set(
      file.cases.filter((c) => c.tags.includes("injection")).map((c) => c.slug),
    );
    return {
      route,
      provider,
      model,
      cases: results.length,
      validJsonPct: Math.round((ok.length / Math.max(1, results.length)) * 1000) / 10,
      repaired: ok.filter((row) => row.repaired).length,
      errors: results.length - ok.length,
      matrix,
      ...metrics,
      recallAt75: recallLow,
      latencyP50: percentile(latencies, 50),
      latencyP90: percentile(latencies, 90),
      injectionMaxModelScore: Math.max(
        -1,
        ...ok.filter((row) => injectionCases.has(row.slug)).map((row) => row.modelScore ?? -1),
      ),
      misclassified,
      errorCodes: results
        .filter((row) => row.status === "error")
        .map((row) => `${row.slug}:${row.error}`),
      results,
    };
  });

  console.log(
    `\nEval triáže – ${cases.length} případů, prompt ${promptVersion}, práh ${threshold}`,
  );
  console.table(
    summary.map((row) => ({
      route: row.route,
      "JSON %": row.validJsonPct,
      chyby: row.errors,
      P: row.precision ?? "-",
      R: row.recall ?? "-",
      F1: row.f1 ?? "-",
      [`R@${recallThreshold}`]: row.recallAt75 ?? "-",
      "TP/FP/FN/TN": `${row.matrix.tp}/${row.matrix.fp}/${row.matrix.fn}/${row.matrix.tn}`,
      "p50 ms": row.latencyP50 ?? "-",
      "p90 ms": row.latencyP90 ?? "-",
      opravy: row.repaired,
      "injekce max (model)": row.injectionMaxModelScore < 0 ? "-" : row.injectionMaxModelScore,
    })),
  );
  for (const row of summary) {
    if (row.misclassified.length > 0) {
      console.log(
        `\n${row.route} – špatně zařazené: ${row.misclassified.map((m) => `${m.slug} (${m.expected}, ${m.score})`).join(", ")}`,
      );
    }
    if (row.errorCodes.length > 0)
      console.log(`${row.route} – chyby: ${row.errorCodes.join(", ")}`);
  }

  const outDir = join(REPO_ROOT, "eval-results");
  const safeVersion = promptVersion.replace(/[^a-z0-9.@+-]/gi, "_");
  const outFile = join(outDir, `${new Date().toISOString().slice(0, 10)}-${safeVersion}.json`);
  writeFileSync(
    outFile,
    `${JSON.stringify({ createdAt: new Date().toISOString(), promptVersion, threshold, recallThreshold, cases: cases.length, summary }, null, 2)}\n`,
  );
  console.log(`\nUloženo: ${outFile}`);
}

main().catch((error: unknown) => {
  log.fatal({ err: error instanceof Error ? error.message : String(error) }, "Eval selhal");
  process.exit(1);
});
