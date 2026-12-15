import { assertNoError, type DbClient } from "./client";
import type { Json } from "./database.types";

export type NotificationChannel = "telegram" | "email";
export type NotificationKind =
  "job_alert" | "daily_summary" | "budget_stop" | "weekly_report" | "run_failure" | "prospect";

/** Kandidát na upozornění – vše, co potřebuje text zprávy. */
export interface AlertCandidateRow {
  id: number;
  title: string;
  url: string | null;
  final_score: number | null;
  triage_score: number | null;
  attractiveness: string | null;
  risk_level: string | null;
  effective_hourly_rate_czk: number | null;
  budget_min: number | null;
  budget_max: number | null;
  currency: string | null;
  budget_type: string;
  priority_score: number | null;
  fetched_at: string;
  source_name: string | null;
  hours_likely: number | null;
}

/**
 * Poptávky, které mohou spustit upozornění: vyhodnocené, nové, ne duplicitní, nedávno stažené
 * a se skóre ≥ minScore (finální, jinak triáž). Atraktivitu a riziko filtruje volající
 * (pravidla jsou v kódu, ne v SQL), už odeslaná upozornění vyřadí unikátní klíč při claimu.
 */
export async function listAlertCandidates(
  db: DbClient,
  options: { minScore: number; since: Date; limit: number },
): Promise<AlertCandidateRow[]> {
  const { data, error } = await db
    .from("jobs")
    .select(
      "id, title, url, final_score, triage_score, attractiveness, risk_level, effective_hourly_rate_czk, budget_min, budget_max, currency, budget_type, priority_score, fetched_at, sources!inner(name, type), analyses(estimated_hours_likely, created_at)",
    )
    .in("analysis_status", ["triaged", "analyzed"])
    .eq("status", "new")
    .is("duplicate_of", null)
    // Vývojová mock data nikdy neupozorňují
    .neq("sources.type", "mock")
    .gte("fetched_at", options.since.toISOString())
    .or(
      `final_score.gte.${options.minScore},and(final_score.is.null,triage_score.gte.${options.minScore})`,
    )
    .order("created_at", { referencedTable: "analyses", ascending: false })
    .limit(1, { referencedTable: "analyses" })
    .limit(options.limit);
  assertNoError(error, "Načtení kandidátů na upozornění");
  return (data ?? []).map((row) => ({
    id: row.id,
    title: row.title,
    url: row.url,
    final_score: row.final_score,
    triage_score: row.triage_score,
    attractiveness: row.attractiveness,
    risk_level: row.risk_level,
    effective_hourly_rate_czk: row.effective_hourly_rate_czk,
    budget_min: row.budget_min,
    budget_max: row.budget_max,
    currency: row.currency,
    budget_type: row.budget_type,
    priority_score: row.priority_score,
    fetched_at: row.fetched_at,
    source_name: row.sources.name,
    hours_likely: row.analyses[0]?.estimated_hours_likely ?? null,
  }));
}

/**
 * Zarezervuje upozornění (insert s unikátním klíčem). Vrací false, pokud už bylo odesláno –
 * díky tomu ani dva souběžné běhy nepošlou stejnou zprávu dvakrát.
 */
export async function claimNotification(
  db: DbClient,
  entry: {
    channel: NotificationChannel;
    kind: NotificationKind;
    dedupeKey: string;
    jobId?: number | null;
    payload?: Json;
  },
): Promise<number | null> {
  const { data, error } = await db
    .from("notifications")
    .insert({
      channel: entry.channel,
      kind: entry.kind,
      dedupe_key: entry.dedupeKey,
      job_id: entry.jobId ?? null,
      payload: entry.payload ?? {},
    })
    .select("id")
    .single();
  if (error?.code === "23505") return null;
  assertNoError(error, "Zápis upozornění");
  return data?.id ?? null;
}

/** Odeslání selhalo – rezervaci zrušíme, aby to příští běh zkusil znovu. */
export async function releaseNotification(db: DbClient, id: number): Promise<void> {
  const { error } = await db.from("notifications").delete().eq("id", id);
  assertNoError(error, "Zrušení rezervace upozornění");
}
