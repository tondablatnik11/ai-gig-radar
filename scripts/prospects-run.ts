/**
 * Hledání klientů: jeden běh sběru podniků, auditu webů a AI vyhodnocení.
 *
 *   pnpm prospects:run                          všechny kroky (collect → audit → ai)
 *   pnpm prospects:run --step=collect           jen sběr podniků z OpenStreetMap
 *   pnpm prospects:run --region=CZ-41           jen vybraný kraj (i vypnutý)
 *   pnpm prospects:run --limit=30               strop auditů / AI vyhodnocení na běh
 *   pnpm prospects:run --trigger=cron           původ spuštění (cron | manual | local | ui)
 *
 * Aplikace nic neodesílá podnikům – jen připraví podklady k ručnímu oslovení.
 * Výsledek každého kroku je v tabulce runs (type = prospect).
 */
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { parseArgs } from "node:util";
import {
  RUN_TRIGGERS,
  createServiceClient,
  claimNotification,
  finishRun,
  getLatestProfile,
  insertLlmCalls,
  listAuditsForAi,
  listBusinessesForAudit,
  loadTodayLlmUsage,
  releaseNotification,
  saveProspectAnalysis,
  LEAD_SCORE,
  listProspectRegions,
  readRegionCursor,
  saveAudit,
  saveRegionCursor,
  startRun,
  upsertBusinesses,
  type BusinessCategory,
  type BusinessRow,
  type DbClient,
  type RunErrorEntry,
  type RunTrigger,
} from "@gig-radar/core/db";
import { ServerEnvSchema, parseEnv, type ServerEnv } from "@gig-radar/core/env";
import { DEFAULT_PROFILE } from "@gig-radar/core/profile";
import {
  buildProspectPrompt,
  finalizeProspect,
  PROSPECT_AGENT,
  ProspectOutputSchema,
} from "@gig-radar/core/agents";
import {
  AllRoutesFailedError,
  LlmBudgetExceededError,
  createLlmRuntime,
  getAgentConfig,
} from "@gig-radar/core/llm";
import { createLogger, type Logger } from "@gig-radar/core/logger";
import {
  formatProspectSummary,
  sendTelegramMessage,
  type ProspectSummaryItem,
} from "@gig-radar/core/notify";
import {
  PoliteHttpClient,
  assertPublicUrl,
  auditWebsite,
  collectRegion,
  fetchPageSpeed,
  isRegionDue,
  normalizeName,
  planAudits,
  queryOverpass,
} from "@gig-radar/sources";
import { REPO_ROOT, loadLocalEnv } from "./lib/local-env";

loadLocalEnv();
const log = createLogger("prospects-run");

const STEPS = ["collect", "audit", "ai", "all"] as const;
type Step = (typeof STEPS)[number];

/** Kolik obvodů ORP se sbírá za jeden běh (Overpass je sdílená služba – šetrně). */
const DISTRICTS_PER_RUN = 3;
/** Odstup mezi dotazy na Overpass. */
const OVERPASS_DELAY_MS = 10_000;
/** Časový rozpočet kroku auditu (job má timeout 20 min, zbytek je pro AI). */
const AUDIT_BUDGET_MS = 8 * 60_000;
/** Kolik různých webů se prověřuje souběžně (na jednu doménu vždy jen jeden požadavek). */
const AUDIT_CONCURRENCY = 4;
const MAX_PAGE_BYTES = 2_000_000;
/** Časový rozpočet kroku AI. */
const AI_BUDGET_MS = 7 * 60_000;
/** Od jakého skóre jde podnik do Telegram souhrnu. */
const NOTIFY_SCORE = 90;

async function loadChains(): Promise<Set<string>> {
  const raw = JSON.parse(await readFile(resolve(REPO_ROOT, "config", "chains.json"), "utf8")) as {
    chains?: unknown;
  };
  const list = Array.isArray(raw.chains) ? raw.chains.filter((c) => typeof c === "string") : [];
  return new Set(list.map((name) => normalizeName(name as string)));
}

async function stepCollect(
  db: DbClient,
  options: { region: string | null; trigger: RunTrigger },
  parentLog: Logger,
): Promise<void> {
  const now = new Date();
  const regions = (await listProspectRegions(db)).filter((region) =>
    options.region ? region.code === options.region : region.enabled,
  );
  const due = regions.filter((region) =>
    isRegionDue(
      {
        pendingDistricts: readRegionCursor(region.cursor).pendingDistricts,
        lastCollectedAt: region.last_collected_at,
      },
      now,
    ),
  );
  if (due.length === 0) {
    parentLog.info({ regions: regions.length }, "Sběr: žádný kraj není na řadě");
    return;
  }
  // Jeden kraj za běh: dokončí se rychleji a Overpass dostává jen pár dotazů
  const region = due[0]!;
  const runId = await startRun(db, {
    type: "prospect",
    trigger: options.trigger,
    meta: { step: "collect", region: region.code },
  });
  const errors: RunErrorEntry[] = [];
  try {
    const chains = await loadChains();
    const result = await collectRegion(
      { code: region.code, pendingDistricts: readRegionCursor(region.cursor).pendingDistricts },
      {
        query: (text) => queryOverpass(text, { logger: parentLog }),
        chains,
        maxDistricts: DISTRICTS_PER_RUN,
        delayMs: OVERPASS_DELAY_MS,
        logger: parentLog,
      },
    );
    const saved = await upsertBusinesses(db, result.items);
    const finished = result.pendingDistricts.length === 0;
    await saveRegionCursor(
      db,
      region.code,
      { pendingDistricts: result.pendingDistricts },
      finished ? now : null,
    );
    for (const district of result.failed) {
      errors.push({ scope: "collect", message: `Obvod ${district} se nepodařilo sebrat` });
    }
    const summary = {
      region: region.code,
      found: result.items.length,
      inserted: saved.inserted,
      updated: saved.updated,
      chains: result.items.filter((item) => item.isChain).length,
      pending: result.pendingDistricts.length,
      failed: result.failed,
      finished,
    };
    await finishRun(db, runId, {
      status: errors.length > 0 ? (result.items.length > 0 ? "partial" : "failed") : "ok",
      itemsFound: result.items.length,
      itemsNew: saved.inserted,
      errors,
      meta: { step: "collect", ...summary },
    });
    parentLog.info(summary, "Sběr kraje hotový");
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await finishRun(db, runId, {
      status: "failed",
      errors: [{ scope: "collect", message }],
      meta: { step: "collect", region: region.code },
    });
    throw error;
  }
}

async function stepAudit(
  db: DbClient,
  env: ServerEnv,
  options: { limit: number; trigger: RunTrigger },
  parentLog: Logger,
): Promise<void> {
  const now = new Date();
  const deadline = Date.now() + AUDIT_BUDGET_MS;
  const businesses = await listBusinessesForAudit(db, { limit: options.limit, now });
  if (businesses.length === 0) {
    parentLog.info({}, "Audit: žádný podnik nečeká");
    return;
  }
  const runId = await startRun(db, {
    type: "prospect",
    trigger: options.trigger,
    meta: { step: "audit" },
  });
  const byId = new Map<number, BusinessRow>(businesses.map((business) => [business.id, business]));
  const plan = planAudits(businesses);
  const errors: RunErrorEntry[] = [];
  const counts = { websites: 0, noWebsite: 0, unreachable: 0, saved: 0, skipped: 0 };

  for (const id of plan.withoutWebsite) {
    await saveAudit(
      db,
      id,
      {
        kind: "no_website",
        checks: [{ id: "reachable", status: "na", value: "web podle OpenStreetMap nezjištěn" }],
        pagespeed: null,
        excerpt: null,
      },
      now,
    );
    counts.noWebsite += 1;
    counts.saved += 1;
  }

  const http = new PoliteHttpClient({
    minDelayMs: 3000,
    timeoutMs: 20_000,
    maxRetries: 1,
    maxBytes: MAX_PAGE_BYTES,
    guard: (url) => assertPublicUrl(url),
  });
  const pagespeed = (url: string) => fetchPageSpeed(url, { apiKey: env.PAGESPEED_API_KEY ?? null });
  const queue = [...plan.groups];
  const worker = async () => {
    for (let group = queue.shift(); group; group = queue.shift()) {
      if (Date.now() > deadline) {
        counts.skipped += group.ids.length;
        continue;
      }
      const first = byId.get(group.ids[0]!)!;
      try {
        const audit = await auditWebsite(group.website, {
          http,
          pagespeed,
          category: first.category as BusinessCategory,
          now,
        });
        const reachable = audit.checks.find((item) => item.id === "reachable");
        if (reachable?.status === "fail") counts.unreachable += 1;
        for (const id of group.ids) {
          await saveAudit(
            db,
            id,
            {
              kind: "website",
              checks: audit.checks,
              pagespeed: audit.pagespeed,
              excerpt: audit.excerpt,
            },
            now,
          );
          counts.saved += 1;
        }
        counts.websites += 1;
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        errors.push({ scope: "audit", message: `${group.domain}: ${message.slice(0, 160)}` });
        parentLog.warn({ domain: group.domain, err: message }, "Audit webu selhal");
      }
    }
  };
  await Promise.all(Array.from({ length: AUDIT_CONCURRENCY }, () => worker()));

  const summary = { found: businesses.length, ...counts, errors: errors.length };
  await finishRun(db, runId, {
    status: errors.length === 0 ? "ok" : counts.saved > 0 ? "partial" : "failed",
    itemsFound: businesses.length,
    itemsAnalyzed: counts.saved,
    errors,
    meta: { step: "audit", ...summary },
  });
  parentLog.info(summary, "Audit hotový");
}

async function stepAi(
  db: DbClient,
  env: ServerEnv,
  options: { limit: number; trigger: RunTrigger },
  parentLog: Logger,
): Promise<void> {
  const audits = await listAuditsForAi(db, options.limit);
  if (audits.length === 0) {
    parentLog.info({}, "AI: žádný audit nečeká");
    return;
  }
  const profile = await getLatestProfile(db);
  if (!profile) throw new Error("V DB není profil – spusťte pnpm db:seed");

  // Dokud uživatel balíčky neuloží (starší verze profilu), nabízí se výchozí balíčky
  const outreach =
    profile.data.outreach.packages.length > 0
      ? profile.data.outreach
      : { ...profile.data.outreach, packages: DEFAULT_PROFILE.outreach.packages };
  const profileData = { ...profile.data, outreach };

  const runtime = createLlmRuntime({
    env: process.env,
    logger: parentLog,
    maxRequestsPerDay: env.DAILY_LLM_REQUEST_BUDGET,
    maxCostUsdPerDay: env.DAILY_LLM_BUDGET_USD,
    today: await loadTodayLlmUsage(db),
  });
  const agent = getAgentConfig(runtime.agents, PROSPECT_AGENT);
  if (!agent.chain.some((id) => runtime.registry.get(id).available)) {
    throw new Error(`Žádná route agenta ${PROSPECT_AGENT} nemá klíč (${agent.chain.join(", ")})`);
  }

  const runId = await startRun(db, {
    type: "prospect",
    trigger: options.trigger,
    meta: { step: "ai" },
  });
  const deadline = Date.now() + AI_BUDGET_MS;
  const errors: RunErrorEntry[] = [];
  const strong: ProspectSummaryItem[] = [];
  const counts = { analyzed: 0, leads: 0, failed: 0, dropped_findings: 0, injection: 0 };
  let tokensIn = 0;
  let tokensOut = 0;
  let costUsd = 0;
  let stopped: string | null = null;

  for (const audit of audits) {
    if (Date.now() > deadline) {
      stopped = "time_budget";
      break;
    }
    const prompt = buildProspectPrompt(audit, profileData);
    try {
      const llm = await runtime.router.run({
        agent: PROSPECT_AGENT,
        schema: ProspectOutputSchema,
        system: prompt.system,
        prompt: prompt.prompt,
        chain: agent.chain,
        temperature: agent.temperature,
        maxOutputTokens: agent.maxOutputTokens,
        timeoutMs: agent.timeoutMs,
        deadline,
        context: { runId, jobId: null },
      });
      await insertLlmCalls(db, llm.calls, { runId, agentRunId: null });
      tokensIn += llm.tokensIn;
      tokensOut += llm.tokensOut;
      costUsd += llm.costUsd;
      const result = finalizeProspect(llm.output, {
        checks: audit.checks,
        packages: outreach.packages,
        signature: outreach.signature,
        excerpt: audit.excerpt,
      });
      await saveProspectAnalysis(db, audit.auditId, result, {
        model: llm.model,
        route: llm.route,
        promptVersion: prompt.promptVersion,
      });
      counts.analyzed += 1;
      counts.dropped_findings += result.dropped_findings;
      if (result.injection_detected) counts.injection += 1;
      if (result.opportunity_score >= LEAD_SCORE) counts.leads += 1;
      if (result.opportunity_score >= NOTIFY_SCORE) {
        strong.push({
          id: audit.business.id,
          name: audit.business.name,
          municipality: audit.business.municipality,
          score: result.opportunity_score,
          topFinding: result.findings[0]?.text ?? null,
        });
      }
    } catch (error) {
      if (error instanceof LlmBudgetExceededError) {
        await insertLlmCalls(db, error.calls, { runId, agentRunId: null });
        stopped = "llm_budget";
        break;
      }
      if (error instanceof AllRoutesFailedError) {
        await insertLlmCalls(db, error.calls, { runId, agentRunId: null });
      }
      counts.failed += 1;
      const message = error instanceof Error ? error.message : String(error);
      errors.push({
        scope: "ai",
        message: `podnik ${audit.business.id}: ${message.slice(0, 160)}`,
      });
      parentLog.warn({ business_id: audit.business.id, err: message }, "AI vyhodnocení selhalo");
    }
  }

  let notified = 0;
  if (strong.length > 0 && !(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID)) {
    parentLog.warn(
      { strong: strong.length },
      "Telegram není nastaven (TELEGRAM_BOT_TOKEN / TELEGRAM_CHAT_ID) – souhrn se neposílá",
    );
  }
  if (strong.length > 0 && env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID) {
    const fresh: ProspectSummaryItem[] = [];
    const claims: number[] = [];
    for (const item of strong) {
      const claimId = await claimNotification(db, {
        channel: "telegram",
        kind: "prospect",
        dedupeKey: `business:${item.id}`,
        payload: { score: item.score },
      });
      if (claimId !== null) {
        fresh.push(item);
        claims.push(claimId);
      }
    }
    if (fresh.length > 0) {
      const telegram = { token: env.TELEGRAM_BOT_TOKEN, chatId: env.TELEGRAM_CHAT_ID };
      const sent = await sendTelegramMessage(
        telegram,
        formatProspectSummary(fresh, env.APP_BASE_URL),
      );
      if (sent.ok) notified = fresh.length;
      else {
        for (const claimId of claims) await releaseNotification(db, claimId);
        parentLog.warn({ status: sent.status, error: sent.error }, "Souhrn klientů se neodeslal");
      }
    }
  }

  const summary = { found: audits.length, ...counts, notified, stopped };
  await finishRun(db, runId, {
    status: counts.failed === 0 ? "ok" : counts.analyzed > 0 ? "partial" : "failed",
    itemsFound: audits.length,
    itemsAnalyzed: counts.analyzed,
    errors,
    tokensIn,
    tokensOut,
    costUsd,
    meta: { step: "ai", ...summary },
  });
  parentLog.info(summary, "AI vyhodnocení hotové");
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      step: { type: "string", default: "all" },
      region: { type: "string" },
      limit: { type: "string", default: "30" },
      trigger: { type: "string", default: "local" },
    },
  });
  const step = values.step as Step;
  if (!STEPS.includes(step)) throw new Error(`Neznámý krok: ${values.step}`);
  const trigger = values.trigger as RunTrigger;
  if (!RUN_TRIGGERS.includes(trigger)) throw new Error(`Neznámý trigger: ${values.trigger}`);
  const region = values.region?.trim() || null;
  if (region && !/^CZ-\d{2}$/.test(region)) throw new Error(`Neplatný kód kraje: ${region}`);

  const limit = Number.parseInt(values.limit ?? "30", 10);
  if (!Number.isInteger(limit) || limit < 1 || limit > 200) {
    throw new Error(`Neplatný limit: ${values.limit}`);
  }

  const env = parseEnv(ServerEnvSchema);
  const db = createServiceClient(env);
  let failed = false;

  if (step === "collect" || step === "all") {
    try {
      await stepCollect(db, { region, trigger }, log);
    } catch (error) {
      failed = true;
      log.error({ err: error instanceof Error ? error.message : String(error) }, "Sběr selhal");
    }
  }

  if (step === "audit" || step === "all") {
    try {
      await stepAudit(db, env, { limit, trigger }, log);
    } catch (error) {
      failed = true;
      log.error({ err: error instanceof Error ? error.message : String(error) }, "Audit selhal");
    }
  }

  if (step === "ai" || step === "all") {
    try {
      await stepAi(db, env, { limit, trigger }, log);
    } catch (error) {
      failed = true;
      log.error({ err: error instanceof Error ? error.message : String(error) }, "AI krok selhal");
    }
  }

  if (failed) process.exitCode = 1;
}

main().catch((error: unknown) => {
  log.error({ err: error instanceof Error ? error.message : String(error) }, "Běh selhal");
  process.exitCode = 1;
});
