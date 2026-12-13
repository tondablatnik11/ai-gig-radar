import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "./database.types";

/** Typovaný Supabase klient (session uživatele i service role). */
export type DbClient = SupabaseClient<Database>;

/** Chyba databázové operace s kontextem (bez citlivých dat). */
export class DbError extends Error {
  readonly code: string | undefined;

  constructor(context: string, cause: { message: string; code?: string }) {
    super(`${context}: ${cause.message}`);
    this.name = "DbError";
    this.code = cause.code;
  }
}

/** Vyhodí DbError, pokud PostgREST vrátil chybu. */
export function assertNoError(
  error: { message: string; code?: string } | null,
  context: string,
): void {
  if (error) throw new DbError(context, error);
}

/**
 * Klient se service role klíčem – obchází RLS. Jen pro skripty, CI a serverový kód.
 * Ve webu se smí volat jen ze souboru označeného `import "server-only"`.
 */
export function createServiceClient(env: {
  NEXT_PUBLIC_SUPABASE_URL: string;
  SUPABASE_SERVICE_ROLE_KEY: string;
}): DbClient {
  return createClient<Database>(env.NEXT_PUBLIC_SUPABASE_URL, env.SUPABASE_SERVICE_ROLE_KEY, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

/** Rozdělí pole na dávky (PostgREST má limit délky URL u filtrů `in`). */
export function chunk<T>(items: readonly T[], size: number): T[][] {
  if (size < 1) throw new RangeError("Velikost dávky musí být >= 1");
  const result: T[][] = [];
  for (let i = 0; i < items.length; i += size) result.push(items.slice(i, i + size));
  return result;
}
