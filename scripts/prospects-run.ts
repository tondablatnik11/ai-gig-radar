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
  finishRun,
  listBusinessesForAudit,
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
import { createLogger, type Logger } from "@gig-radar/core/logger";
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

  if (failed) process.exitCode = 1;
}

main().catch((error: unknown) => {
  log.error({ err: error instanceof Error ? error.message : String(error) }, "Běh selhal");
  process.exitCode = 1;
});
