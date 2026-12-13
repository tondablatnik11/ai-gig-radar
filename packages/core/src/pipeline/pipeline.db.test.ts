/**
 * Integrační test AI pipeline proti skutečné Supabase DB – místo LLM jede mock model.
 * Ověřuje, že zápisy projdou CHECK constrainty a FK (runs, agent_runs, llm_calls,
 * analyses, jobs) a že dočasné selhání nechá poptávku pending s backoffem.
 * Vše, co test založí, na konci smaže.
 */
import { randomBytes } from "node:crypto";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pino } from "pino";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { TriageOutput } from "../agents/triage";
import { createServiceClient, type DbClient } from "../db/client";
import { upsertJobs } from "../db/jobs";
import { getLatestProfile, type StoredProfile } from "../db/profile";
import { startRun } from "../db/runs";
import { createTestRouter, httpError, scriptedModel } from "../llm/test-helpers";
import type { NormalizedJob } from "../schemas/job";
import { runTriage } from "./run-triage";

const rootEnv = resolve(import.meta.dirname, "..", "..", "..", "..", ".env.local");
if (existsSync(rootEnv)) process.loadEnvFile(rootEnv);
const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? "";
const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY ?? "";
const hasDb = Boolean(url && serviceKey);

const suffix = randomBytes(4).toString("hex");
const agent = { chain: ["a_prompt"], temperature: 0.1, maxOutputTokens: 2048, timeoutMs: 60_000 };
const logger = pino({ level: "silent" });

const job = (externalId: string, title: string, description: string): NormalizedJob => ({
  externalId,
  url: null,
  title,
  description,
  budgetMin: 12_000,
  budgetMax: 12_000,
  currency: "CZK",
  budgetType: "fixed",
  language: "cs",
  postedAt: new Date().toISOString(),
  bidsCount: null,
  raw: { test: true },
});

const triageOutput: TriageOutput = {
  language: "cs",
  category: "web",
  summary: "Landing page.",
  deliverables: ["landing page"],
  tech_stack: ["HTML"],
  budget: { type: "fixed", min: 12_000, max: 12_000, currency: "CZK" },
  deadline: null,
  risk_signals: [{ code: "other", note: "Test." }],
  missing_info: ["hosting"],
  strengths: ["Sedí na profil"],
  concerns: [],
  approach: ["Návrh", "Realizace"],
  client_questions: ["Kde bude web hostovaný?"],
  estimated_hours: { min: 8, likely: 10, max: 14 },
  confidence: 0.8,
  reasoning: "Testovací odůvodnění.",
  triage_score: 88,
  verdict: "strong",
};

describe.skipIf(!hasDb)("pipeline: triáž zapisuje do DB", () => {
  let db: DbClient;
  let sourceId: number;
  let profile: StoredProfile;
  const runIds: number[] = [];
  const ids: Record<string, number> = {};

  beforeAll(async () => {
    db = createServiceClient({
      NEXT_PUBLIC_SUPABASE_URL: url,
      SUPABASE_SERVICE_ROLE_KEY: serviceKey,
    });
    const stored = await getLatestProfile(db);
    if (!stored) throw new Error("V DB chybí profil (pnpm db:seed)");
    profile = stored;
    const { data, error } = await db
      .from("sources")
      .insert({
        slug: `test-pipeline-${suffix}`,
        name: "Test pipeline",
        type: "mock",
        enabled: false,
      })
      .select("id")
      .single();
    if (error || !data) throw new Error(`source: ${error?.message}`);
    sourceId = data.id;
    await upsertJobs(db, sourceId, [
      job(
        "ok",
        "Landing page pro jazykovou školu",
        "Jednostránkový web s formulářem a ceníkem, texty dodáme.",
      ),
      job(
        "phone",
        "Telefonování klientům",
        "Hledáme člověka na telefonování firmám a domlouvání schůzek.",
      ),
      job(
        "fail",
        "Úprava loga pro kavárnu",
        "Potřebujeme upravit barvy loga a připravit varianty pro sociální sítě.",
      ),
    ]);
    const { data: rows } = await db
      .from("jobs")
      .select("id, external_id")
      .eq("source_id", sourceId);
    for (const row of rows ?? []) ids[row.external_id] = row.id;
  });

  afterAll(async () => {
    if (!db) return;
    for (const runId of runIds) {
      await db.from("llm_calls").delete().eq("run_id", runId);
      await db.from("analyses").delete().eq("run_id", runId);
      await db.from("agent_runs").delete().eq("run_id", runId);
    }
    if (sourceId) {
      await db.from("jobs").delete().eq("source_id", sourceId);
      await db.from("sources").delete().eq("id", sourceId);
    }
    for (const runId of runIds) await db.from("runs").delete().eq("id", runId);
  });

  it("pre-filtr + úspěšná triáž: stav, skóre, atraktivita, analyses, agent_runs, llm_calls", async () => {
    const model = scriptedModel([JSON.stringify(triageOutput)]);
    const { router } = createTestRouter({ a_prompt: model.model });
    const runId = await startRun(db, { type: "analyze", trigger: "local" });
    runIds.push(runId);
    const summary = await runTriage(
      db,
      { runner: router, profile, agent, logger },
      {
        runId,
        limit: 10,
        deadline: Date.now() + 60_000,
        maxJobAgeDays: 21,
        jobIds: [ids.ok!, ids.phone!],
      },
    );
    expect(summary).toMatchObject({
      selected: 2,
      prefiltered: 1,
      triaged: 1,
      stoppedReason: "done",
    });

    const { data: jobs } = await db
      .from("jobs")
      .select(
        "external_id, analysis_status, triage_score, attractiveness, effective_hourly_rate_czk, prefilter_reason",
      )
      .in("id", [ids.ok!, ids.phone!]);
    const byId = Object.fromEntries((jobs ?? []).map((row) => [row.external_id, row]));
    expect(byId.phone).toMatchObject({ analysis_status: "prefiltered" });
    expect(byId.ok).toMatchObject({
      analysis_status: "triaged",
      triage_score: 88,
      attractiveness: "high",
      effective_hourly_rate_czk: 1200,
    });

    const { data: analyses } = await db
      .from("analyses")
      .select("stage, agent, verdict, route")
      .eq("run_id", runId);
    expect(analyses).toEqual([
      { stage: "triage", agent: "triage", verdict: "strong", route: "a_prompt" },
    ]);
    const { count: callCount } = await db
      .from("llm_calls")
      .select("id", { count: "exact", head: true })
      .eq("run_id", runId)
      .not("agent_run_id", "is", null);
    expect(callCount).toBe(1);
  });

  it("dočasné selhání všech routes: pending + attempts 1 + next_retry_at, bez failed", async () => {
    const model = scriptedModel([httpError(503)]);
    const { router } = createTestRouter({ a_prompt: model.model });
    const runId = await startRun(db, { type: "analyze", trigger: "local" });
    runIds.push(runId);
    const before = Date.now();
    const summary = await runTriage(
      db,
      { runner: router, profile, agent, logger },
      { runId, limit: 10, deadline: Date.now() + 60_000, maxJobAgeDays: 21, jobIds: [ids.fail!] },
    );
    expect(summary).toMatchObject({ retryLater: 1, failed: 0 });
    const { data } = await db
      .from("jobs")
      .select("analysis_status, analysis_attempts, next_retry_at")
      .eq("id", ids.fail!)
      .single();
    expect(data).toMatchObject({ analysis_status: "pending", analysis_attempts: 1 });
    expect(Date.parse(data!.next_retry_at!)).toBeGreaterThanOrEqual(before + 14 * 60_000);

    // Během backoffu se poptávka znovu nevybere
    const again = await runTriage(
      db,
      { runner: router, profile, agent, logger },
      { runId, limit: 10, deadline: Date.now() + 60_000, maxJobAgeDays: 21, jobIds: [ids.fail!] },
    );
    expect(again.selected).toBe(0);
  });
});
