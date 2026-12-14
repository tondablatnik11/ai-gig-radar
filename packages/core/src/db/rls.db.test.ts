/**
 * Integrační testy proti skutečné Supabase databázi (cloud projekt pro vývoj).
 * Ověřují RLS (anon a cizí uživatel nevidí nic), trigger historie stavů, unikátnost
 * a idempotenci upsertu. Vše, co test založí, na konci smaže.
 *
 *   pnpm test:db      (potřebuje NEXT_PUBLIC_SUPABASE_URL, …_PUBLISHABLE_KEY, SUPABASE_SERVICE_ROLE_KEY)
 */
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { NormalizedJob } from "../schemas/job";
import { createServiceClient, type DbClient } from "./client";
import type { Database } from "./database.types";
import { changeJobStatus, listJobs, upsertJobs } from "./jobs";

// Lokálně si test načte kořenový .env.local sám (v CI jdou proměnné ze secrets)
const rootEnv = resolve(import.meta.dirname, "..", "..", "..", "..", ".env.local");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);

const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const publishableKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ?? "";
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const hasDb = Boolean(url && publishableKey && serviceKey);

const suffix = randomBytes(4).toString("hex");
const TEST_SOURCE_SLUG = `test-db-${suffix}`;

function userClient(): DbClient {
  return createClient<Database>(url, publishableKey, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

function testJob(externalId: string, title: string, description: string): NormalizedJob {
  return {
    externalId,
    url: null,
    title,
    description,
    budgetMin: 1000,
    budgetMax: 2000,
    currency: "CZK",
    budgetType: "fixed",
    language: "cs",
    postedAt: new Date().toISOString(),
    bidsCount: null,
    raw: { test: true },
  };
}

describe.skipIf(!hasDb)("databáze: RLS, triggery, upsert", () => {
  let admin: DbClient;
  let owner: DbClient;
  let stranger: DbClient;
  let anon: DbClient;
  const userIds: string[] = [];
  let sourceId: number;

  async function createSignedInUser(label: string): Promise<{ id: string; client: DbClient }> {
    const email = `${label}-${suffix}@gig-radar.test`;
    const password = randomBytes(24).toString("base64url");
    const { data, error } = await admin.auth.admin.createUser({
      email,
      password,
      email_confirm: true,
    });
    if (error || !data.user) throw new Error(`createUser: ${error?.message}`);
    userIds.push(data.user.id);
    const client = userClient();
    const { error: signInError } = await client.auth.signInWithPassword({ email, password });
    if (signInError) throw new Error(`signIn: ${signInError.message}`);
    return { id: data.user.id, client };
  }

  beforeAll(async () => {
    admin = createServiceClient({
      NEXT_PUBLIC_SUPABASE_URL: url,
      SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    });
    anon = userClient();

    const ownerUser = await createSignedInUser("rls-owner");
    owner = ownerUser.client;
    stranger = (await createSignedInUser("rls-stranger")).client;

    const { error: ownerError } = await admin.from("app_owner").insert({ user_id: ownerUser.id });
    if (ownerError) throw new Error(`app_owner: ${ownerError.message}`);

    const { data: source, error: sourceError } = await admin
      .from("sources")
      .insert({ slug: TEST_SOURCE_SLUG, name: "Test DB", type: "mock", enabled: false })
      .select("id")
      .single();
    if (sourceError || !source) throw new Error(`source: ${sourceError?.message}`);
    sourceId = source.id;
  });

  afterAll(async () => {
    if (!admin) return;
    if (sourceId) {
      await admin.from("jobs").delete().eq("source_id", sourceId);
      await admin.from("sources").delete().eq("id", sourceId);
    }
    // Smazání uživatelů smaže kaskádou i jejich řádky v app_owner
    for (const id of userIds) await admin.auth.admin.deleteUser(id);
  });

  it("upsert: první běh vloží, druhý nic nezmění, cross-post označí jako duplicitu", async () => {
    const jobs = [
      testJob("a", "Překlad katalogu do angličtiny", "Katalog 20 stran, termín týden."),
      testJob("b", "Logo pro pekárnu", "Jednoduché logo a barevná varianta."),
      // stejný obsah jako "a", jen jinak formátovaný → duplicita
      testJob("c", "PŘEKLAD katalogu do angličtiny!", "Katalog 20 stran,  termín týden"),
    ];
    const first = await upsertJobs(admin, sourceId, jobs);
    expect(first).toMatchObject({ found: 3, inserted: 3, updated: 0, unchanged: 0 });
    expect(first.duplicatesMarked).toBe(1);

    const second = await upsertJobs(admin, sourceId, jobs);
    expect(second).toMatchObject({ inserted: 0, updated: 0, unchanged: 3, duplicatesMarked: 0 });

    const changed = await upsertJobs(admin, sourceId, [
      testJob("b", "Logo pro pekárnu", "Logo, barevná varianta a vizitky."),
    ]);
    expect(changed).toMatchObject({ inserted: 0, updated: 1 });
  });

  it("unikátní (source_id, external_id) odmítne druhý stejný řádek", async () => {
    const row = {
      source_id: sourceId,
      external_id: "unique-1",
      title: "Test",
      content_hash: "x".repeat(64),
    };
    const { error: firstError } = await admin.from("jobs").insert(row);
    expect(firstError).toBeNull();
    const { error } = await admin.from("jobs").insert(row);
    expect(error?.code).toBe("23505");
  });

  it("anon (bez přihlášení) nevidí žádná data", async () => {
    for (const table of [
      "jobs",
      "sources",
      "profile",
      "runs",
      "llm_calls",
      "prospect_regions",
      "businesses",
      "business_audits",
    ] as const) {
      const { data, error } = await anon.from(table).select("*").limit(1);
      // anon nemá práva vůbec (42501), případně by RLS vrátila prázdno
      expect(error !== null || (data ?? []).length === 0, `tabulka ${table}`).toBe(true);
    }
  });

  it("přihlášený uživatel, který není vlastník, nevidí nic a nic nezapíše", async () => {
    const { data: jobs } = await stranger.from("jobs").select("id").eq("source_id", sourceId);
    expect(jobs ?? []).toEqual([]);

    const { error: insertError } = await stranger
      .from("sources")
      .insert({ slug: `hack-${suffix}`, name: "x", type: "mock" });
    expect(insertError).not.toBeNull();

    const { data: updated } = await stranger
      .from("jobs")
      .update({ status: "won" })
      .eq("source_id", sourceId)
      .select("id");
    expect(updated ?? []).toEqual([]);
  });

  it("vlastník vidí data, fulltext funguje bez diakritiky", async () => {
    const { data } = await owner.from("jobs").select("id").eq("source_id", sourceId);
    expect((data ?? []).length).toBeGreaterThanOrEqual(3);

    const result = await listJobs(owner, { q: "preklad katalogu", includeDuplicates: true });
    const titles = result.jobs.map((job) => job.title);
    expect(titles).toContain("Překlad katalogu do angličtiny");
  });

  it("změna stavu zapíše historii včetně poznámky (trigger)", async () => {
    const { data: job } = await owner
      .from("jobs")
      .select("id")
      .eq("source_id", sourceId)
      .eq("external_id", "b")
      .single();
    if (!job) throw new Error("Testovací poptávka chybí");

    await changeJobStatus(owner, job.id, "contacted", "Poslán pitch");
    const { data: events } = await owner
      .from("pipeline_events")
      .select("from_status, to_status, note")
      .eq("job_id", job.id);
    expect(events).toEqual([{ from_status: "new", to_status: "contacted", note: "Poslán pitch" }]);

    // cizí uživatel stav změnit nesmí
    await expect(changeJobStatus(stranger, job.id, "won")).rejects.toThrow();
  });
});
