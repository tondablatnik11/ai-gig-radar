/**
 * AI pipeline nad frontou poptávek: pre-filtr → sloučená triáž (1 LLM volání) → atraktivita.
 *
 *   pnpm pipeline:run                     do 20 pending poptávek
 *   pnpm pipeline:run --limit=5           jen 5 poptávek
 *   pnpm pipeline:run --job=12 --job=15   konkrétní poptávky (musí být pending)
 *   pnpm pipeline:run --trigger=cron      jak byl běh spuštěn
 *
 * Výsledek je v tabulkách runs, agent_runs, llm_calls, analyses a jobs.
 * Do konzole jde jen souhrn s čísly – žádný obsah poptávek (logy CI jsou veřejné).
 */
import { parseArgs } from "node:util";
import {
  RUN_TRIGGERS,
  createServiceClient,
  finishRun,
  getLatestProfile,
  loadTodayLlmUsage,
  startRun,
  type RunTrigger,
} from "@gig-radar/core/db";
import { ServerEnvSchema, parseEnv } from "@gig-radar/core/env";
import { createLlmRuntime, getAgentConfig } from "@gig-radar/core/llm";
import { createLogger } from "@gig-radar/core/logger";
import { notifyBudgetStop, sendTelegramMessage } from "@gig-radar/core/notify";
import { runTriage } from "@gig-radar/core/pipeline";
import { TRIAGE_AGENT } from "@gig-radar/core/agents";
import { loadLocalEnv } from "./lib/local-env";

loadLocalEnv();
const log = createLogger("pipeline-run");

async function main(): Promise<number> {
  const { values } = parseArgs({
    options: {
      limit: { type: "string", default: "20" },
      job: { type: "string", multiple: true },
      trigger: { type: "string", default: "local" },
    },
  });
  const trigger = values.trigger as RunTrigger;
  if (!RUN_TRIGGERS.includes(trigger)) throw new Error(`Neznámý trigger: ${values.trigger}`);
  const limit = Number(values.limit);
  if (!Number.isInteger(limit) || limit < 1) throw new Error("--limit musí být kladné celé číslo");
  const jobIds = (values.job ?? []).map(Number);
  if (jobIds.some((id) => !Number.isInteger(id))) throw new Error("--job musí být číslo");

  const env = parseEnv(ServerEnvSchema);
  const db = createServiceClient(env);
  const profile = await getLatestProfile(db);
  if (!profile) throw new Error("V DB není profil – spusťte pnpm db:seed");

  const today = await loadTodayLlmUsage(db);
  const runtime = createLlmRuntime({
    env: process.env,
    logger: log,
    maxRequestsPerDay: env.DAILY_LLM_REQUEST_BUDGET,
    maxCostUsdPerDay: env.DAILY_LLM_BUDGET_USD,
    today,
  });
  const agent = getAgentConfig(runtime.agents, TRIAGE_AGENT);
  const available = agent.chain.filter((id) => runtime.registry.get(id).available);
  log.info(
    {
      chain: agent.chain,
      available,
      requests_today: today.requests,
      profile_version: profile.version,
    },
    "Start AI pipeline",
  );

  if (available.length === 0) {
    // Bez jediné použitelné route by se poptávkám jen zbytečně ubíraly pokusy
    console.error(
      `Žádná route agenta ${TRIAGE_AGENT} nemá klíč (${agent.chain.join(", ")}). Doplňte klíče do .env.local a spusťte pnpm llm:probe.`,
    );
    return 1;
  }

  const started = Date.now();
  const runId = await startRun(db, { type: "analyze", trigger, meta: { agent: TRIAGE_AGENT } });
  try {
    const summary = await runTriage(
      db,
      { runner: runtime.router, profile, agent, logger: log },
      {
        runId,
        limit,
        deadline: started + env.PIPELINE_TIME_BUDGET_SEC * 1000,
        maxJobAgeDays: env.MAX_JOB_AGE_DAYS,
        ...(jobIds.length > 0 ? { jobIds } : {}),
      },
    );
    const status =
      summary.retryLater + summary.failed > 0 || summary.stoppedReason !== "done"
        ? "partial"
        : "ok";
    await finishRun(db, runId, {
      status,
      itemsFound: summary.selected,
      itemsAnalyzed: summary.triaged,
      errors: summary.errors,
      tokensIn: summary.tokensIn,
      tokensOut: summary.tokensOut,
      costUsd: summary.costUsd,
      meta: {
        agent: TRIAGE_AGENT,
        prefiltered: summary.prefiltered,
        retry_later: summary.retryLater,
        failed: summary.failed,
        stopped: summary.stoppedReason,
        routes: summary.routes,
      },
    });

    console.log(`\nBěh #${runId} (${status}) za ${((Date.now() - started) / 1000).toFixed(1)} s`);
    console.table({
      vybráno: summary.selected,
      "pre-filtr": summary.prefiltered,
      triáž: summary.triaged,
      "další pokus později": summary.retryLater,
      failed: summary.failed,
      "tokeny in/out": `${summary.tokensIn}/${summary.tokensOut}`,
      "cena USD": summary.costUsd,
      zastaveno: summary.stoppedReason ?? "-",
    });
    if (Object.keys(summary.routes).length > 0) console.table(summary.routes);

    // Denní limit vyčerpán → jednou denně upozornit (sekce B zadání)
    if (summary.stoppedReason === "llm_budget" && env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
      const telegram = { token: env.TELEGRAM_BOT_TOKEN, chatId: env.TELEGRAM_CHAT_ID };
      const usage = await loadTodayLlmUsage(db);
      const outcome = await notifyBudgetStop(db, (html) => sendTelegramMessage(telegram, html), {
        now: new Date(),
        requests: usage.requests,
        costUsd: usage.costUsd,
        limitRequests: env.DAILY_LLM_REQUEST_BUDGET,
        limitUsd: env.DAILY_LLM_BUDGET_USD,
      });
      log.warn({ outcome }, "Denní limit LLM vyčerpán");
    }
    return 0;
  } catch (error) {
    await finishRun(db, runId, {
      status: "failed",
      errors: [
        { scope: "pipeline", message: error instanceof Error ? error.message : String(error) },
      ],
    });
    throw error;
  }
}

main()
  .then((code) => process.exit(code))
  .catch((error: unknown) => {
    log.fatal(
      { err: error instanceof Error ? error.message : String(error) },
      "AI pipeline selhala",
    );
    process.exit(1);
  });
