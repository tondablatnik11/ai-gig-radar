import {
  claimNotification,
  listAlertCandidates,
  releaseNotification,
  type AlertCandidateRow,
} from "../db/notifications";
import type { DbClient } from "../db/client";
import { formatBudget } from "../format";
import type { Logger } from "../logger";
import { escapeHtml, type SendResult } from "./telegram";

// ---------------------------------------------------------------------------------------
// Upozornění na silné poptávky (sekce E zadání): skóre ≥ NOTIFY_THRESHOLD, atraktivita ≥ ok,
// riziko ≠ high, nikdy dvakrát pro stejnou poptávku. Skóre = finální (fáze 2b), dokud
// neexistuje, tak triáž.
// ---------------------------------------------------------------------------------------

export type MessageSender = (html: string) => Promise<SendResult>;

const ATTRACTIVE = new Set(["ok", "high"]);

export function alertScore(
  job: Pick<AlertCandidateRow, "final_score" | "triage_score">,
): number | null {
  return job.final_score ?? job.triage_score;
}

/** Splňuje poptávka pravidla pro upozornění? */
export function isAlertWorthy(job: AlertCandidateRow, threshold: number): boolean {
  const score = alertScore(job);
  return (
    score !== null &&
    score >= threshold &&
    job.attractiveness !== null &&
    ATTRACTIVE.has(job.attractiveness) &&
    job.risk_level !== "high"
  );
}

const ATTRACTIVENESS_LABEL: Record<string, string> = { high: "vysoká", ok: "dobrá" };

export function formatJobAlert(job: AlertCandidateRow, appBaseUrl: string): string {
  const score = alertScore(job);
  const scoreLabel = job.final_score !== null ? "skóre" : "triáž";
  const lines = [
    `🎯 <b>${escapeHtml(job.title)}</b>`,
    `${scoreLabel} <b>${score ?? "–"}</b>/100 · ${escapeHtml(job.source_name ?? "neznámý zdroj")}`,
    `Rozpočet: ${escapeHtml(formatBudget(job.budget_min, job.budget_max, job.currency, job.budget_type))}`,
  ];
  const details: string[] = [];
  if (job.hours_likely !== null) details.push(`odhad ${job.hours_likely} h`);
  if (job.effective_hourly_rate_czk !== null) {
    details.push(`sazba ${Math.round(job.effective_hourly_rate_czk).toLocaleString("cs-CZ")} Kč/h`);
  }
  if (job.attractiveness)
    details.push(`atraktivita ${ATTRACTIVENESS_LABEL[job.attractiveness] ?? job.attractiveness}`);
  if (details.length > 0) lines.push(details.join(" · "));
  const base = appBaseUrl.replace(/\/+$/, "");
  lines.push(`<a href="${escapeHtml(`${base}/jobs/${job.id}`)}">Detail v aplikaci</a>`);
  if (job.url) lines.push(`<a href="${escapeHtml(job.url)}">Původní poptávka</a>`);
  return lines.join("\n");
}

/** Pořadí odeslání: prioritní skóre, pak skóre (sekce G5 zadání). */
export function sortAlerts(jobs: AlertCandidateRow[]): AlertCandidateRow[] {
  return [...jobs].sort(
    (a, b) =>
      (b.priority_score ?? -1) - (a.priority_score ?? -1) ||
      (alertScore(b) ?? 0) - (alertScore(a) ?? 0) ||
      a.id - b.id,
  );
}

export interface JobAlertsOptions {
  send: MessageSender;
  threshold: number;
  appBaseUrl: string;
  now: Date;
  logger: Logger;
  /** Jen poptávky stažené v posledních N hodinách – starý backlog nespamuje. */
  lookbackHours?: number;
  maxPerRun?: number;
}

export interface JobAlertsSummary {
  candidates: number;
  eligible: number;
  sent: number;
  alreadySent: number;
  failed: number;
}

export async function runJobAlerts(
  db: DbClient,
  options: JobAlertsOptions,
): Promise<JobAlertsSummary> {
  const since = new Date(options.now.getTime() - (options.lookbackHours ?? 48) * 3_600_000);
  const candidates = await listAlertCandidates(db, {
    minScore: options.threshold,
    since,
    limit: 100,
  });
  const eligible = sortAlerts(candidates.filter((job) => isAlertWorthy(job, options.threshold)));
  const summary: JobAlertsSummary = {
    candidates: candidates.length,
    eligible: eligible.length,
    sent: 0,
    alreadySent: 0,
    failed: 0,
  };
  for (const job of eligible) {
    if (summary.sent >= (options.maxPerRun ?? 10)) break;
    const claimId = await claimNotification(db, {
      channel: "telegram",
      kind: "job_alert",
      dedupeKey: `job:${job.id}`,
      jobId: job.id,
      payload: { score: alertScore(job) },
    });
    if (claimId === null) {
      summary.alreadySent += 1;
      continue;
    }
    const result = await options.send(formatJobAlert(job, options.appBaseUrl));
    if (result.ok) {
      summary.sent += 1;
      options.logger.info({ job_id: job.id }, "Upozornění odesláno");
    } else {
      summary.failed += 1;
      await releaseNotification(db, claimId);
      options.logger.warn(
        { job_id: job.id, status: result.status, error: result.error },
        "Upozornění se nepodařilo odeslat",
      );
    }
  }
  return summary;
}

/** Jednou denně: pipeline zastavil denní limit LLM volání / nákladů. */
export async function notifyBudgetStop(
  db: DbClient,
  send: MessageSender,
  info: { now: Date; requests: number; costUsd: number; limitRequests: number; limitUsd: number },
): Promise<"sent" | "already_sent" | "failed"> {
  const day = info.now.toISOString().slice(0, 10);
  const claimId = await claimNotification(db, {
    channel: "telegram",
    kind: "budget_stop",
    dedupeKey: `day:${day}`,
    payload: { requests: info.requests, cost_usd: info.costUsd },
  });
  if (claimId === null) return "already_sent";
  const limits = [`${info.limitRequests} volání`];
  if (info.limitUsd > 0) limits.push(`${info.limitUsd} USD`);
  const result = await send(
    [
      "⛔ <b>AI pipeline zastavena – denní limit</b>",
      `Dnes ${info.requests} LLM volání, ${info.costUsd.toFixed(2)} USD (limit ${limits.join(" / ")}).`,
      "Zbylé poptávky čekají ve frontě a vyhodnotí se po půlnoci UTC.",
    ].join("\n"),
  );
  if (result.ok) return "sent";
  await releaseNotification(db, claimId);
  return "failed";
}
