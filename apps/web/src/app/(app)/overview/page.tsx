import { getJobStats, getOverview, listJobs, listRecentRuns } from "@gig-radar/core/db";
import { formatBudget, formatDateTime } from "@gig-radar/core/format";
import { JOB_STATUS_LABELS, type JobStatus } from "@gig-radar/core/schemas";
import { ArrowUpRight } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { BarList, ColumnChart } from "@/components/charts";
import { EmptyState, PageHeader, Panel } from "@/components/panel";
import { ScoreMark } from "@/components/score";
import { Skeleton } from "@/components/ui/skeleton";
import { requireOwner } from "@/lib/auth";
import { getServerEnv } from "@/lib/server-env";
import { cn } from "cn";

export const metadata: Metadata = { title: "Přehled" };

const RUN_TYPE_LABELS: Record<string, string> = {
  fetch: "Sběr",
  analyze: "AI triáž",
  notify: "Upozornění",
  report: "Report",
  eval: "Eval",
};

const RUN_STATUS_LABELS: Record<string, string> = {
  ok: "v pořádku",
  partial: "částečně",
  failed: "selhal",
  running: "běží",
};

function shortDay(day: string): string {
  const [, month, date] = day.split("-");
  return `${Number(date)}. ${Number(month)}.`;
}

function linkClass() {
  return "text-signal inline-flex items-center gap-1 text-xs font-medium underline-offset-4 hover:underline";
}

async function OverviewContent() {
  const { db } = await requireOwner();
  const { DISPLAY_THRESHOLD } = getServerEnv();
  const [stats, overview, top, runs] = await Promise.all([
    getJobStats(db, DISPLAY_THRESHOLD),
    getOverview(db, { days: 14, strongThreshold: DISPLAY_THRESHOLD }),
    listJobs(db, { sort: "score", status: "new", limit: 6 }),
    listRecentRuns(db, 6),
  ]);

  const pipelineActive = overview.statusCounts.contacted + overview.statusCounts.negotiating;
  const scored = overview.scoreBins.reduce((sum, value) => sum + value, 0);
  const thresholdBin = Math.floor(DISPLAY_THRESHOLD / 5);

  const kpis = [
    {
      label: "Silní kandidáti",
      value: stats.strong,
      hint: `skóre ${DISPLAY_THRESHOLD}+`,
      href: "/jobs?sort=score",
    },
    { label: "Nové za 24 h", value: stats.last24h, hint: "staženo radarem", href: "/jobs" },
    { label: "Čeká na AI", value: stats.pending, hint: "příští běh", href: undefined },
    {
      label: "V jednání",
      value: pipelineActive,
      hint: "osloveno a vyjednávání",
      href: "/pipeline",
    },
    {
      label: "Získané zakázky",
      value: overview.statusCounts.won,
      hint: "celkem",
      href: "/pipeline",
    },
  ];

  return (
    <div className="flex flex-col gap-6">
      <section
        aria-label="Klíčová čísla"
        className="bg-card border-border grid grid-cols-2 overflow-hidden rounded-xl border sm:grid-cols-3 lg:grid-cols-5"
      >
        {kpis.map((kpi, index) => {
          const body = (
            <>
              <span className="text-muted-foreground text-xs">{kpi.label}</span>
              <span
                className={cn(
                  "text-3xl font-bold tracking-tight tabular-nums",
                  index === 0 && "text-signal",
                )}
              >
                {kpi.value}
              </span>
              <span className="text-muted-foreground text-xs">{kpi.hint}</span>
            </>
          );
          const cellClass = "border-border flex flex-col gap-1 border-t border-l p-4 -mt-px -ml-px";
          return kpi.href ? (
            <Link
              key={kpi.label}
              href={kpi.href}
              className={cn(cellClass, "hover:bg-muted/50 focus-visible:bg-muted/50 outline-none")}
            >
              {body}
            </Link>
          ) : (
            <div key={kpi.label} className={cellClass}>
              {body}
            </div>
          );
        })}
      </section>

      <div className="grid gap-6 lg:grid-cols-2">
        <Panel
          title="Příliv poptávek"
          description="Nově stažené poptávky za posledních 14 dní (bez duplicit)"
        >
          <ColumnChart
            caption="Počet nově stažených poptávek po dnech"
            valueHeader="Poptávek"
            data={overview.daily.map((item, index) => ({
              key: item.day,
              label: shortDay(item.day),
              axisLabel: (overview.daily.length - 1 - index) % 3 === 0 ? shortDay(item.day) : "",
              value: item.count,
            }))}
          />
        </Panel>
        <Panel
          title="Rozdělení AI skóre"
          description={`${scored} vyhodnocených poptávek, ${overview.unscored} bez skóre. Plně vybarvené jsou od prahu ${DISPLAY_THRESHOLD}.`}
        >
          <ColumnChart
            caption="Počet poptávek podle AI skóre po 5 bodech"
            valueHeader="Poptávek"
            marker={{ beforeIndex: thresholdBin, label: `práh ${DISPLAY_THRESHOLD}` }}
            data={overview.scoreBins.map((count, index) => ({
              key: String(index),
              label: `skóre ${index * 5}–${index === 19 ? 100 : index * 5 + 4}`,
              axisLabel: index % 4 === 0 ? String(index * 5) : "",
              value: count,
              emphasis: index >= thresholdBin,
            }))}
          />
        </Panel>
      </div>

      <div className="grid gap-6 lg:grid-cols-3">
        <Panel
          title="Nejlepší k vyřízení"
          description="Stav K vyřízení, seřazeno podle skóre"
          className="lg:col-span-2"
          action={
            <Link href="/jobs?sort=score&status=new" className={linkClass()}>
              Všechny
              <ArrowUpRight className="size-3.5" aria-hidden="true" />
            </Link>
          }
          bodyClassName="p-0"
        >
          {top.jobs.length === 0 ? (
            <div className="p-5">
              <EmptyState>Žádné poptávky k vyřízení. Spusťte radar v levém panelu.</EmptyState>
            </div>
          ) : (
            <ul className="divide-border divide-y">
              {top.jobs.map((job) => (
                <li key={job.id}>
                  <Link
                    href={`/jobs/${job.id}`}
                    className="hover:bg-muted/50 focus-visible:bg-muted/50 grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-4 px-5 py-3 outline-none sm:grid-cols-[3.5rem_minmax(0,1fr)_9rem]"
                  >
                    <ScoreMark
                      finalScore={job.final_score}
                      triageScore={job.triage_score}
                      analysisStatus={job.analysis_status}
                    />
                    <span className="flex min-w-0 flex-col gap-0.5">
                      <span className="truncate text-sm font-medium">{job.title}</span>
                      <span className="text-muted-foreground truncate text-xs">
                        {job.source?.name} · {formatDateTime(job.posted_at ?? job.fetched_at)}
                      </span>
                    </span>
                    <span className="text-muted-foreground hidden text-right text-xs tabular-nums sm:block">
                      {formatBudget(job.budget_min, job.budget_max, job.currency, job.budget_type)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </Panel>

        <div className="flex flex-col gap-6">
          <Panel
            title="Obchodní pipeline"
            action={
              <Link href="/pipeline" className={linkClass()}>
                Otevřít
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </Link>
            }
          >
            <BarList
              data={(
                ["new", "contacted", "negotiating", "won", "lost", "archived"] as JobStatus[]
              ).map((status) => ({
                key: status,
                label: JOB_STATUS_LABELS[status],
                value: overview.statusCounts[status],
                href: `/jobs?status=${status}`,
              }))}
            />
          </Panel>
          <Panel
            title="Zdroje"
            description={`Silné = skóre ${DISPLAY_THRESHOLD}+`}
            action={
              <Link href="/sources" className={linkClass()}>
                Správa
                <ArrowUpRight className="size-3.5" aria-hidden="true" />
              </Link>
            }
          >
            {overview.bySource.length === 0 ? (
              <EmptyState>Zatím žádné poptávky.</EmptyState>
            ) : (
              <BarList
                data={overview.bySource.map((source) => ({
                  key: source.slug,
                  label: source.name,
                  value: source.count,
                  note: source.strong > 0 ? `${source.strong} silných` : undefined,
                  href: `/jobs?source=${source.slug}`,
                }))}
              />
            )}
          </Panel>
        </div>
      </div>

      <Panel
        title="Poslední běhy"
        action={
          <Link href="/runs" className={linkClass()}>
            Historie
            <ArrowUpRight className="size-3.5" aria-hidden="true" />
          </Link>
        }
        bodyClassName="p-0"
      >
        {runs.length === 0 ? (
          <div className="p-5">
            <EmptyState>Radar ještě neběžel.</EmptyState>
          </div>
        ) : (
          <ul className="divide-border divide-y text-sm">
            {runs.map((run) => (
              <li
                key={run.id}
                className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-3 px-5 py-2.5 sm:grid-cols-[9rem_minmax(0,1fr)_auto]"
              >
                <span className="text-muted-foreground hidden text-xs tabular-nums sm:block">
                  {formatDateTime(run.started_at)}
                </span>
                <span className="min-w-0 truncate">
                  <span className="font-medium">{RUN_TYPE_LABELS[run.type] ?? run.type}</span>
                  {run.source ? (
                    <span className="text-muted-foreground"> · {run.source.name}</span>
                  ) : null}
                  <span className="text-muted-foreground">
                    {" "}
                    ·{" "}
                    {run.type === "analyze"
                      ? `${run.items_analyzed} vyhodnoceno`
                      : `${run.items_found} nalezeno, ${run.items_new} nových`}
                  </span>
                </span>
                <span
                  className={cn(
                    "text-xs",
                    run.status === "failed"
                      ? "text-score-bad font-medium"
                      : "text-muted-foreground",
                  )}
                >
                  {RUN_STATUS_LABELS[run.status] ?? run.status}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}

function OverviewSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Načítám přehled">
      <Skeleton className="h-28 w-full rounded-xl" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Skeleton className="h-64 rounded-xl" />
        <Skeleton className="h-64 rounded-xl" />
      </div>
      <Skeleton className="h-80 w-full rounded-xl" />
    </div>
  );
}

export default function OverviewPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Přehled"
        description="Co radar našel, jak to AI ohodnotila a kde máte rozjednané zakázky."
      />
      <Suspense fallback={<OverviewSkeleton />}>
        <OverviewContent />
      </Suspense>
    </div>
  );
}
