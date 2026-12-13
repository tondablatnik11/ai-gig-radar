"use server";

import { summarizeRunsBetween, type RunSummary } from "@gig-radar/core/db";
import {
  dispatchRadarWorkflow,
  getLatestRadarRun,
  nextScheduledRun,
  type RadarRunStatus,
} from "@gig-radar/core/github";
import { createLogger } from "@gig-radar/core/logger";
import { requireOwner } from "@/lib/auth";
import { getServerEnv } from "@/lib/server-env";

// Panel „Radar“: spuštění workflow radar.yml a čtení jeho stavu (polling z klienta).

const log = createLogger("web-radar");

const REASONS: Record<string, string> = {
  unauthorized: "GitHub token je neplatný nebo nemá oprávnění Actions (čtení i zápis).",
  not_found: "Repozitář nebo workflow radar.yml nebylo nalezeno.",
  invalid: "GitHub odmítl požadavek. Zkontrolujte větev v GITHUB_DISPATCH_REF.",
  network: "GitHub teď neodpovídá. Zkusím to znovu za chvíli.",
  http: "GitHub vrátil chybu. Zkusím to znovu za chvíli.",
};

const NOT_CONFIGURED =
  "Ovládání radaru není nastavené: ve Vercelu chybí GITHUB_DISPATCH_TOKEN nebo GITHUB_REPOSITORY.";

export interface RunNowResult {
  ok: boolean;
  message?: string;
}

/** Spustí workflow radar.yml (sběr + triáž + upozornění) mimo hodinový cron. */
export async function runNow(): Promise<RunNowResult> {
  await requireOwner();
  const env = getServerEnv();
  if (!env.GITHUB_DISPATCH_TOKEN || !env.GITHUB_REPOSITORY) {
    return { ok: false, message: NOT_CONFIGURED };
  }
  const result = await dispatchRadarWorkflow({
    token: env.GITHUB_DISPATCH_TOKEN,
    repository: env.GITHUB_REPOSITORY,
    ref: env.GITHUB_DISPATCH_REF,
    inputs: { trigger: "ui" },
  });
  if (result.ok) {
    log.info("Workflow radar spuštěn z UI");
    return { ok: true };
  }
  log.warn({ status: result.status, reason: result.reason }, "Spuštění workflow selhalo");
  return { ok: false, message: REASONS[result.reason] ?? REASONS.http };
}

export interface RadarStatus {
  configured: boolean;
  run: RadarRunStatus | null;
  /** Výsledek posledního běhu z tabulky runs (jen u dokončeného běhu). */
  summary: RunSummary | null;
  nextScheduledAt: string;
  error?: string;
}

/** Stav posledního běhu radaru; klient se ptá každých pár sekund, když běh probíhá. */
export async function getRadarStatus(): Promise<RadarStatus> {
  const { db } = await requireOwner();
  const env = getServerEnv();
  const nextScheduledAt = nextScheduledRun(new Date()).toISOString();
  if (!env.GITHUB_DISPATCH_TOKEN || !env.GITHUB_REPOSITORY) {
    return { configured: false, run: null, summary: null, nextScheduledAt, error: NOT_CONFIGURED };
  }

  const result = await getLatestRadarRun({
    token: env.GITHUB_DISPATCH_TOKEN,
    repository: env.GITHUB_REPOSITORY,
  });
  if (!result.ok) {
    log.warn({ reason: result.reason }, "Stav workflow se nepodařilo načíst");
    return {
      configured: true,
      run: null,
      summary: null,
      nextScheduledAt,
      error: REASONS[result.reason] ?? REASONS.http,
    };
  }

  let summary: RunSummary | null = null;
  if (result.run?.status === "completed") {
    // Skripty zapisují běhy do DB mezi vytvořením a posledním updatem workflow
    const to = new Date(new Date(result.run.updatedAt).getTime() + 60_000).toISOString();
    summary = await summarizeRunsBetween(db, result.run.createdAt, to);
  }
  return { configured: true, run: result.run, summary, nextScheduledAt };
}
