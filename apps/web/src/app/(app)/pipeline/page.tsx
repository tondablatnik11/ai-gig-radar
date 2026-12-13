import { listPipelineJobs } from "@gig-radar/core/db";
import { formatBudget, formatDateTime } from "@gig-radar/core/format";
import { JOB_STATUS_LABELS } from "@gig-radar/core/schemas";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { JobStatusSelect } from "@/components/job-controls";
import { PageHeader } from "@/components/panel";
import { ScoreMark } from "@/components/score";
import { Skeleton } from "@/components/ui/skeleton";
import { requireOwner } from "@/lib/auth";
import { cn } from "cn";

export const metadata: Metadata = { title: "Pipeline" };

// Obchodní pipeline: sloupce podle stavu, karty seřazené podle skóre.
// Přesun karty = výběr stavu na kartě (funguje i z klávesnice a na mobilu).

const COLUMN_HINTS: Record<string, string> = {
  new: "Vyhodnocené, zatím bez reakce",
  contacted: "Poslaná nabídka nebo dotaz",
  negotiating: "Domlouvání rozsahu a ceny",
  won: "Zakázka je vaše",
  lost: "Klient vybral jinak",
};

const ACCENT: Record<string, string> = {
  new: "bg-signal",
  contacted: "bg-score-mid",
  negotiating: "bg-score-mid",
  won: "bg-score-strong",
  lost: "bg-score-bad",
};

async function Board() {
  const { db } = await requireOwner();
  const columns = await listPipelineJobs(db, 40);
  return (
    <div className="-mx-4 overflow-x-auto px-4 pb-2 sm:-mx-6 sm:px-6 lg:mx-0 lg:px-0">
      <div className="grid min-w-[68rem] grid-cols-5 items-start gap-3">
        {columns.map((column) => (
          <section
            key={column.status}
            aria-labelledby={`col-${column.status}`}
            className="bg-muted/40 border-border flex flex-col rounded-xl border"
          >
            <header className="flex flex-col gap-0.5 px-3 pt-3 pb-2">
              <div className="flex items-center gap-2">
                <span
                  aria-hidden="true"
                  className={cn("size-2 rounded-full", ACCENT[column.status])}
                />
                <h2 id={`col-${column.status}`} className="text-sm font-semibold">
                  {JOB_STATUS_LABELS[column.status]}
                </h2>
                <span className="text-muted-foreground ml-auto text-xs tabular-nums">
                  {column.total}
                </span>
              </div>
              <p className="text-muted-foreground text-xs">{COLUMN_HINTS[column.status]}</p>
            </header>
            <ul className="flex max-h-[70vh] flex-col gap-2 overflow-y-auto px-2 pb-2">
              {column.jobs.length === 0 ? (
                <li className="text-muted-foreground border-border rounded-lg border border-dashed px-3 py-5 text-center text-xs">
                  Prázdné
                </li>
              ) : (
                column.jobs.map((job) => (
                  <li
                    key={job.id}
                    className="bg-card border-border flex flex-col gap-2 rounded-lg border p-2.5 shadow-xs"
                  >
                    <div className="flex items-start gap-2.5">
                      <div className="w-10 shrink-0">
                        <ScoreMark
                          finalScore={job.final_score}
                          triageScore={job.triage_score}
                          analysisStatus={job.analysis_status}
                        />
                      </div>
                      <Link
                        href={`/jobs/${job.id}`}
                        className="line-clamp-3 min-w-0 text-[13px] leading-snug font-medium underline-offset-4 hover:underline"
                      >
                        {job.title}
                      </Link>
                    </div>
                    <div className="text-muted-foreground flex flex-wrap gap-x-2 text-[11px]">
                      <span>{job.source?.name}</span>
                      <span className="tabular-nums">
                        {formatBudget(
                          job.budget_min,
                          job.budget_max,
                          job.currency,
                          job.budget_type,
                        )}
                      </span>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-muted-foreground text-[11px] tabular-nums">
                        {formatDateTime(job.posted_at ?? job.fetched_at)}
                      </span>
                      <JobStatusSelect jobId={job.id} status={job.status} compact />
                    </div>
                  </li>
                ))
              )}
              {column.total > column.jobs.length ? (
                <li>
                  <Link
                    href={`/jobs?status=${column.status}&sort=score`}
                    className="text-signal block py-1 text-center text-xs underline-offset-4 hover:underline"
                  >
                    Dalších {column.total - column.jobs.length} v seznamu
                  </Link>
                </li>
              ) : null}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

export default function PipelinePage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Pipeline"
        description="Kde je která zakázka. Stav změníte výběrem na kartě; archivované poptávky najdete v seznamu Poptávky."
      />
      <Suspense
        fallback={
          <div className="grid grid-cols-5 gap-3" aria-busy="true" aria-label="Načítám pipeline">
            {Array.from({ length: 5 }, (_, index) => (
              <Skeleton key={index} className="h-96 rounded-xl" />
            ))}
          </div>
        }
      >
        <Board />
      </Suspense>
    </div>
  );
}
