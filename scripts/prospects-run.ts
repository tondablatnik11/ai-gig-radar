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
  listProspectRegions,
  readRegionCursor,
  saveRegionCursor,
  startRun,
  upsertBusinesses,
  type DbClient,
  type RunErrorEntry,
  type RunTrigger,
} from "@gig-radar/core/db";
import { ServerEnvSchema, parseEnv } from "@gig-radar/core/env";
import { createLogger, type Logger } from "@gig-radar/core/logger";
import { collectRegion, isRegionDue, normalizeName, queryOverpass } from "@gig-radar/sources";
import { REPO_ROOT, loadLocalEnv } from "./lib/local-env";

loadLocalEnv();
const log = createLogger("prospects-run");

const STEPS = ["collect", "audit", "ai", "all"] as const;
type Step = (typeof STEPS)[number];

/** Kolik obvodů ORP se sbírá za jeden běh (Overpass je sdílená služba – šetrně). */
const DISTRICTS_PER_RUN = 3;
/** Odstup mezi dotazy na Overpass. */
const OVERPASS_DELAY_MS = 10_000;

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

  if (failed) process.exitCode = 1;
}

main().catch((error: unknown) => {
  log.error({ err: error instanceof Error ? error.message : String(error) }, "Běh selhal");
  process.exitCode = 1;
});
