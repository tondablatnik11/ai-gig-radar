import { assertNoError, type DbClient } from "./client";
import type { Json, Tables } from "./database.types";

export type SourceRow = Tables<"sources">;

export const SOURCE_TYPES = ["mock", "rss", "reddit", "html", "api", "email", "manual"] as const;
export type SourceType = (typeof SOURCE_TYPES)[number];

export const SOURCE_RUN_STATUSES = ["ok", "partial", "failed", "blocked"] as const;
export type SourceRunStatus = (typeof SOURCE_RUN_STATUSES)[number];

export async function listSources(
  db: DbClient,
  options: { enabledOnly?: boolean } = {},
): Promise<SourceRow[]> {
  let query = db.from("sources").select("*").order("slug");
  if (options.enabledOnly) query = query.eq("enabled", true);
  const { data, error } = await query;
  assertNoError(error, "Načtení zdrojů");
  return data ?? [];
}

export async function getSourceBySlug(db: DbClient, slug: string): Promise<SourceRow | null> {
  const { data, error } = await db.from("sources").select("*").eq("slug", slug).maybeSingle();
  assertNoError(error, `Načtení zdroje ${slug}`);
  return data;
}

export interface SourceDefinition {
  slug: string;
  name: string;
  type: SourceType;
  config?: Json;
  language?: "cs" | "en" | "mixed" | null;
}

/**
 * Založí zdroj, nebo aktualizuje jeho název/typ/konfiguraci podle slugu.
 * Příznak `enabled` u existujícího zdroje nemění (vypnutí v UI zůstane).
 */
export async function upsertSource(db: DbClient, source: SourceDefinition): Promise<SourceRow> {
  const { data, error } = await db
    .from("sources")
    .upsert(
      {
        slug: source.slug,
        name: source.name,
        type: source.type,
        config: source.config ?? {},
        language: source.language ?? null,
      },
      { onConflict: "slug" },
    )
    .select("*")
    .single();
  assertNoError(error, `Uložení zdroje ${source.slug}`);
  if (!data) throw new Error(`Zdroj ${source.slug} se nepodařilo uložit`);
  return data;
}

/** Zapíše výsledek posledního běhu zdroje; počítadlo chyb se při úspěchu nuluje. */
export async function recordSourceRun(
  db: DbClient,
  source: Pick<SourceRow, "id" | "error_count">,
  outcome: { status: SourceRunStatus; error?: string | null; httpCache?: NonNullable<Json> },
): Promise<void> {
  const { error } = await db
    .from("sources")
    .update({
      last_run_at: new Date().toISOString(),
      last_status: outcome.status,
      last_error: outcome.error ?? null,
      error_count: outcome.status === "ok" ? 0 : source.error_count + 1,
      ...(outcome.httpCache === undefined ? {} : { http_cache: outcome.httpCache }),
    })
    .eq("id", source.id);
  assertNoError(error, "Zápis výsledku běhu zdroje");
}
