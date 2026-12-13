import "server-only";
import type { DbClient } from "@gig-radar/core/db";
import { redirect } from "next/navigation";
import { connection } from "next/server";
import { cache } from "react";
import { createClient } from "@/lib/supabase/server";

export interface OwnerSession {
  db: DbClient;
  userId: string;
  email: string | null;
}

/** Ověřená session (JWT ověřený přes getClaims), nebo null. Jednou za request. */
export const getSession = cache(async (): Promise<OwnerSession | null> => {
  // Klient i ověření JWT pracují s aktuálním časem – renderovat až při requestu, ne při prerenderu
  await connection();
  const supabase = await createClient();
  const { data, error } = await supabase.auth.getClaims();
  const claims = data?.claims;
  if (error || !claims?.sub) return null;
  return {
    db: supabase,
    userId: claims.sub,
    email: typeof claims.email === "string" ? claims.email : null,
  };
});

/**
 * Každá stránka a akce s daty volá tohle – proxy.ts není jediná ochrana.
 * Nepřihlášený → /login; přihlášený, ale ne vlastník → chybová stránka.
 */
export const requireOwner = cache(async (): Promise<OwnerSession> => {
  const session = await getSession();
  if (!session) redirect("/login");
  const { data, error } = await session.db
    .from("app_owner")
    .select("user_id")
    .eq("user_id", session.userId)
    .maybeSingle();
  if (error || !data) redirect("/auth/error?reason=not_owner");
  return session;
});
