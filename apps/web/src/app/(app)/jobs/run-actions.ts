"use server";

import { dispatchRadarWorkflow } from "@gig-radar/core/github";
import { createLogger } from "@gig-radar/core/logger";
import { requireOwner } from "@/lib/auth";
import { getServerEnv } from "@/lib/server-env";

export interface RunNowState {
  status: "idle" | "ok" | "error";
  message?: string;
}

const log = createLogger("web-run-now");

const REASONS: Record<string, string> = {
  unauthorized: "GitHub token je neplatný nebo nemá oprávnění Actions: write.",
  not_found: "Repozitář nebo workflow radar.yml nebylo nalezeno.",
  invalid: "GitHub odmítl požadavek (zkontrolujte větev GITHUB_DISPATCH_REF).",
  network: "GitHub není dostupný, zkuste to za chvíli.",
  http: "GitHub vrátil chybu, zkuste to za chvíli.",
};

/** Spustí workflow radar.yml (sběr + triáž) mimo hodinový cron. */
export async function runNow(): Promise<RunNowState> {
  await requireOwner();
  const env = getServerEnv();
  if (!env.GITHUB_DISPATCH_TOKEN || !env.GITHUB_REPOSITORY) {
    return {
      status: "error",
      message:
        "Spouštění není nastavené: doplňte GITHUB_DISPATCH_TOKEN a GITHUB_REPOSITORY. Lokálně spusťte pnpm radar:run --no-ai && pnpm pipeline:run.",
    };
  }
  const result = await dispatchRadarWorkflow({
    token: env.GITHUB_DISPATCH_TOKEN,
    repository: env.GITHUB_REPOSITORY,
    ref: env.GITHUB_DISPATCH_REF,
    inputs: { trigger: "ui" },
  });
  if (result.ok) {
    log.info("Workflow radar spuštěn z UI");
    return {
      status: "ok",
      message: "Běh spuštěn. Nové poptávky se objeví zhruba za 2–5 minut (obnovte stránku).",
    };
  }
  log.warn({ status: result.status, reason: result.reason }, "Spuštění workflow selhalo");
  return { status: "error", message: REASONS[result.reason] ?? REASONS.http };
}
