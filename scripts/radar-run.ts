/**
 * Jeden běh radaru: stáhne poptávky ze zapnutých zdrojů, normalizuje, deduplikuje a uloží.
 *
 *   pnpm radar:run                       všechny zapnuté zdroje s adaptérem
 *   pnpm radar:run --source=mock         jen vybraný zdroj (podle slugu)
 *   pnpm radar:run --no-ai               jen sběr (AI triáž je `pnpm pipeline:run`)
 *   pnpm radar:run --trigger=cron        jak byl běh spuštěn (cron | manual | local | ui)
 *
 * Každý zdroj běží izolovaně: chyba jednoho neshodí ostatní. Výsledek je v tabulce runs.
 */
import { parseArgs } from "node:util";
import {
  RUN_TRIGGERS,
  createServiceClient,
  finishRun,
  listSources,
  recordSourceRun,
  startRun,
  upsertJobs,
  type DbClient,
  type RunErrorEntry,
  type RunTrigger,
  type SourceRow,
} from "@gig-radar/core/db";
import { ServerEnvSchema, parseEnv } from "@gig-radar/core/env";
import { createLogger, type Logger } from "@gig-radar/core/logger";
import { getAdapter, normalizeAll } from "@gig-radar/sources";
import { loadLocalEnv } from "./lib/local-env";

loadLocalEnv();
const log = createLogger("radar-run");

interface SourceSummary {
  source: string;
  runId: number | null;
  status: "ok" | "partial" | "failed" | "skipped";
  found: number;
  inserted: number;
  updated: number;
  unchanged: number;
  duplicates: number;
  invalid: number;
  durationMs: number;
  error?: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

async function runSource(
  db: DbClient,
  source: SourceRow,
  trigger: RunTrigger,
  parentLog: Logger,
): Promise<SourceSummary> {
  const started = Date.now();
  const summary: SourceSummary = {
    source: source.slug,
    runId: null,
    status: "skipped",
    found: 0,
    inserted: 0,
    updated: 0,
    unchanged: 0,
    duplicates: 0,
    invalid: 0,
    durationMs: 0,
  };
  const adapter = getAdapter(source.type);
  if (!adapter) {
    parentLog.info(
      { source: source.slug, type: source.type },
      "Zdroj nemá fetch adaptér, přeskakuji",
    );
    return summary;
  }

  const runId = await startRun(db, { type: "fetch", trigger, sourceId: source.id });
  summary.runId = runId;
  const runLog = parentLog.child({ run_id: runId, source: source.slug });
  const errors: RunErrorEntry[] = [];

  try {
    const now = new Date();
    runLog.info("Stahuji poptávky");
    const fetched = await adapter.fetch({
      source: {
        slug: source.slug,
        config: asRecord(source.config),
        httpCache: asRecord(source.http_cache),
      },
      logger: runLog,
      now,
    });

    const { jobs, issues } = normalizeAll(adapter, fetched.items, now);
    for (const issue of issues) {
      runLog.warn({ index: issue.index, external_id: issue.externalId }, issue.message);
      errors.push({
        scope: "normalize",
        message: issue.message,
        ...(issue.externalId ? { externalId: issue.externalId } : {}),
      });
    }

    const result = await upsertJobs(db, source.id, jobs);
    Object.assign(summary, {
      found: fetched.items.length,
      inserted: result.inserted,
      updated: result.updated,
      unchanged: result.unchanged,
      duplicates: result.duplicatesMarked,
      invalid: issues.length,
      status: issues.length > 0 ? "partial" : "ok",
    });

    await finishRun(db, runId, {
      status: summary.status === "partial" ? "partial" : "ok",
      itemsFound: fetched.items.length,
      itemsNew: result.inserted,
      errors,
      meta: {
        updated: result.updated,
        unchanged: result.unchanged,
        duplicates_marked: result.duplicatesMarked,
        repeated_in_batch: result.repeatedInBatch,
        not_modified: fetched.notModified ?? false,
      },
    });
    await recordSourceRun(db, source, {
      status: summary.status === "partial" ? "partial" : "ok",
      error: issues.length > 0 ? `${issues.length} položek neprošlo validací` : null,
      ...(fetched.httpCache ? { httpCache: fetched.httpCache } : {}),
    });
    runLog.info(
      {
        found: summary.found,
        inserted: summary.inserted,
        updated: summary.updated,
        unchanged: summary.unchanged,
        duplicates: summary.duplicates,
        invalid: summary.invalid,
      },
      "Zdroj hotový",
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    summary.status = "failed";
    summary.error = message;
    errors.push({ scope: "source", message });
    runLog.error({ err: error }, "Zdroj selhal");
    // Zápis selhání nesmí shodit zbytek běhu
    await finishRun(db, runId, { status: "failed", errors }).catch((e: unknown) =>
      runLog.error({ err: e }, "Nepodařilo se uzavřít běh"),
    );
    await recordSourceRun(db, source, { status: "failed", error: message }).catch((e: unknown) =>
      runLog.error({ err: e }, "Nepodařilo se zapsat stav zdroje"),
    );
  } finally {
    summary.durationMs = Date.now() - started;
  }
  return summary;
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      source: { type: "string" },
      "no-ai": { type: "boolean", default: false },
      trigger: { type: "string", default: "local" },
    },
    strict: true,
  });
  const trigger = values.trigger as RunTrigger;
  if (!RUN_TRIGGERS.includes(trigger)) {
    throw new Error(
      `Neplatný --trigger "${values.trigger}" (povoleno: ${RUN_TRIGGERS.join(", ")})`,
    );
  }

  const env = parseEnv(ServerEnvSchema);
  const db = createServiceClient(env);

  const all = await listSources(db, { enabledOnly: true });
  const selected = values.source ? all.filter((s) => s.slug === values.source) : all;
  if (values.source && selected.length === 0) {
    throw new Error(`Zdroj "${values.source}" neexistuje nebo je vypnutý (spusťte pnpm db:seed)`);
  }

  log.info({ trigger, sources: selected.map((s) => s.slug), ai: !values["no-ai"] }, "Start běhu");
  const summaries: SourceSummary[] = [];
  for (const source of selected) {
    summaries.push(await runSource(db, source, trigger, log));
  }

  if (!values["no-ai"]) {
    log.info(
      "Sběr hotový – AI triáž spouští samostatně `pnpm pipeline:run` (v CI krok workflow radar.yml)",
    );
  }

  console.table(
    summaries.map(
      ({
        source,
        status,
        found,
        inserted,
        updated,
        unchanged,
        duplicates,
        invalid,
        durationMs,
      }) => ({
        source,
        status,
        found,
        inserted,
        updated,
        unchanged,
        duplicates,
        invalid,
        ms: durationMs,
      }),
    ),
  );

  const attempted = summaries.filter((s) => s.status !== "skipped");
  const failed = attempted.filter((s) => s.status === "failed");
  if (attempted.length > 0 && failed.length === attempted.length) {
    log.error("Všechny zdroje selhaly");
    process.exit(1);
  }
}

main().catch((error: unknown) => {
  log.fatal({ err: error }, "Běh radaru selhal");
  process.exit(1);
});
