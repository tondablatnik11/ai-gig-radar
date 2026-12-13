import { assertNoError, type DbClient } from "./client";
import type { Json, Tables } from "./database.types";

export type RunRow = Tables<"runs">;

export const RUN_TYPES = ["fetch", "analyze", "notify", "report", "eval"] as const;
export type RunType = (typeof RUN_TYPES)[number];

export const RUN_TRIGGERS = ["cron", "manual", "local", "ui"] as const;
export type RunTrigger = (typeof RUN_TRIGGERS)[number];

export const RUN_STATUSES = ["running", "ok", "partial", "failed"] as const;
export type RunStatus = (typeof RUN_STATUSES)[number];

/** Chyba v rámci běhu – ukládá se do runs.errors (bez tajných hodnot). */
export interface RunErrorEntry {
  scope: string;
  message: string;
  externalId?: string;
}

export async function startRun(
  db: DbClient,
  input: { type: RunType; trigger: RunTrigger; sourceId?: number | null; meta?: Json },
): Promise<number> {
  const { data, error } = await db
    .from("runs")
    .insert({
      type: input.type,
      trigger: input.trigger,
      source_id: input.sourceId ?? null,
      meta: input.meta ?? {},
    })
    .select("id")
    .single();
  assertNoError(error, "Založení běhu");
  if (!data) throw new Error("Běh se nepodařilo založit");
  return data.id;
}

export async function finishRun(
  db: DbClient,
  runId: number,
  result: {
    status: Exclude<RunStatus, "running">;
    itemsFound?: number;
    itemsNew?: number;
    itemsAnalyzed?: number;
    errors?: RunErrorEntry[];
    meta?: NonNullable<Json>;
    tokensIn?: number;
    tokensOut?: number;
    costUsd?: number;
  },
): Promise<void> {
  const { error } = await db
    .from("runs")
    .update({
      status: result.status,
      finished_at: new Date().toISOString(),
      items_found: result.itemsFound ?? 0,
      items_new: result.itemsNew ?? 0,
      items_analyzed: result.itemsAnalyzed ?? 0,
      errors: (result.errors ?? []) as unknown as NonNullable<Json>,
      tokens_in: result.tokensIn ?? 0,
      tokens_out: result.tokensOut ?? 0,
      cost_usd: result.costUsd ?? 0,
      ...(result.meta === undefined ? {} : { meta: result.meta }),
    })
    .eq("id", runId);
  assertNoError(error, "Uzavření běhu");
}

export async function listRecentRuns(db: DbClient, limit = 20) {
  const { data, error } = await db
    .from("runs")
    .select(
      "id, type, trigger, status, started_at, finished_at, items_found, items_new, items_analyzed, errors, source:sources(slug, name)",
    )
    .order("started_at", { ascending: false })
    .limit(limit);
  assertNoError(error, "Načtení běhů");
  return data ?? [];
}
