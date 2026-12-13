import { getLlmUsageSummary, listRecentRuns } from "@gig-radar/core/db";
import { formatDateTime } from "@gig-radar/core/format";
import type { Metadata } from "next";
import { Suspense } from "react";
import { EmptyState, PageHeader, Panel } from "@/components/panel";
import { Skeleton } from "@/components/ui/skeleton";
import { requireOwner } from "@/lib/auth";
import { cn } from "cn";

export const metadata: Metadata = { title: "Běhy a AI" };

const RUN_TYPE_LABELS: Record<string, string> = {
  fetch: "Sběr",
  analyze: "AI triáž",
  notify: "Upozornění",
  report: "Report",
  eval: "Eval",
};

const TRIGGER_LABELS: Record<string, string> = {
  cron: "plánovaný",
  manual: "ručně",
  local: "lokálně",
};

const RUN_STATUS_LABELS: Record<string, string> = {
  ok: "v pořádku",
  partial: "částečně",
  failed: "selhal",
  running: "běží",
};

const formatNumber = (value: number) => new Intl.NumberFormat("cs-CZ").format(value);

function duration(start: string, end: string | null): string {
  if (!end) return "–";
  const seconds = Math.max(0, Math.round((Date.parse(end) - Date.parse(start)) / 1000));
  return seconds >= 60 ? `${Math.floor(seconds / 60)} min ${seconds % 60} s` : `${seconds} s`;
}

async function LlmUsage() {
  const { db } = await requireOwner();
  const rows = await getLlmUsageSummary(db);
  const total = rows.reduce((sum, row) => sum + row.ok + row.failed, 0);
  return (
    <Panel
      title="AI volání dnes"
      description={`${formatNumber(total)} volání od půlnoci UTC. Všechny modely běží na bezplatných limitech.`}
      bodyClassName="p-0"
    >
      {rows.length === 0 ? (
        <div className="p-5">
          <EmptyState>Dnes ještě žádné AI volání.</EmptyState>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[36rem] text-sm">
            <thead>
              <tr className="border-border text-muted-foreground border-b text-left text-xs">
                <th className="px-5 py-2.5 font-medium">Model</th>
                <th className="px-3 py-2.5 text-right font-medium">Úspěšná</th>
                <th className="px-3 py-2.5 text-right font-medium">Chyby / limity</th>
                <th className="px-3 py-2.5 text-right font-medium">Tokeny</th>
                <th className="px-5 py-2.5 text-right font-medium">Průměrná odezva</th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {rows.map((row) => (
                <tr key={row.route}>
                  <td className="px-5 py-2.5">
                    <div className="font-medium">{row.route}</div>
                    <div className="text-muted-foreground text-xs">{row.model}</div>
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{formatNumber(row.ok)}</td>
                  <td
                    className={cn(
                      "px-3 py-2.5 text-right tabular-nums",
                      row.failed > 0 && "text-score-mid",
                    )}
                  >
                    {formatNumber(row.failed)}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">
                    {formatNumber(row.tokens)}
                  </td>
                  <td className="px-5 py-2.5 text-right tabular-nums">
                    {row.avgLatencyMs !== null ? `${(row.avgLatencyMs / 1000).toFixed(1)} s` : "–"}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

async function RunHistory() {
  const { db } = await requireOwner();
  const runs = await listRecentRuns(db, 40);
  return (
    <Panel
      title="Historie běhů"
      description="Posledních 40 záznamů sběru a AI triáže"
      bodyClassName="p-0"
    >
      {runs.length === 0 ? (
        <div className="p-5">
          <EmptyState>Radar ještě neběžel.</EmptyState>
        </div>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[44rem] text-sm">
            <thead>
              <tr className="border-border text-muted-foreground border-b text-left text-xs">
                <th className="px-5 py-2.5 font-medium">Začátek</th>
                <th className="px-3 py-2.5 font-medium">Typ</th>
                <th className="px-3 py-2.5 font-medium">Výsledek</th>
                <th className="px-3 py-2.5 font-medium">Stav</th>
                <th className="px-5 py-2.5 text-right font-medium">Trvání</th>
              </tr>
            </thead>
            <tbody className="divide-border divide-y">
              {runs.map((run) => {
                const errors = Array.isArray(run.errors) ? run.errors.length : 0;
                return (
                  <tr key={run.id}>
                    <td className="px-5 py-2.5 tabular-nums">{formatDateTime(run.started_at)}</td>
                    <td className="px-3 py-2.5">
                      <span className="font-medium">{RUN_TYPE_LABELS[run.type] ?? run.type}</span>
                      <span className="text-muted-foreground text-xs">
                        {" "}
                        {run.source?.name ?? ""} ({TRIGGER_LABELS[run.trigger] ?? run.trigger})
                      </span>
                    </td>
                    <td className="text-muted-foreground px-3 py-2.5 tabular-nums">
                      {run.type === "analyze"
                        ? `${run.items_analyzed} vyhodnoceno`
                        : `${run.items_found} nalezeno, ${run.items_new} nových`}
                      {errors > 0 ? <span className="text-score-bad">, {errors} chyb</span> : null}
                    </td>
                    <td
                      className={cn(
                        "px-3 py-2.5 text-xs",
                        run.status === "failed"
                          ? "text-score-bad font-medium"
                          : run.status === "ok"
                            ? "text-score-strong"
                            : "text-muted-foreground",
                      )}
                    >
                      {RUN_STATUS_LABELS[run.status] ?? run.status}
                    </td>
                    <td className="px-5 py-2.5 text-right tabular-nums">
                      {duration(run.started_at, run.finished_at)}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </Panel>
  );
}

export default function RunsPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Běhy a AI"
        description="Kdy radar běžel, co našel a kolik AI volání to stálo."
      />
      <Suspense fallback={<Skeleton className="h-56 w-full rounded-xl" />}>
        <LlmUsage />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-xl" />}>
        <RunHistory />
      </Suspense>
    </div>
  );
}
