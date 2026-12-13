import { getJob, getLatestAnalysis } from "@gig-radar/core/db";
import { formatBudget, formatDateTime } from "@gig-radar/core/format";
import { JOB_STATUS_LABELS, type JobStatus } from "@gig-radar/core/schemas";
import { safeExternalUrl } from "@gig-radar/core/url";
import { ChevronLeft, ExternalLink } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AiAssessment } from "@/components/ai-assessment";
import { JobStatusBadge } from "@/components/job-badges";
import { ScoreTrack } from "@/components/score";
import { Skeleton } from "@/components/ui/skeleton";
import { requireOwner } from "@/lib/auth";

export const metadata: Metadata = { title: "Detail poptávky" };

type Params = PageProps<"/jobs/[id]">["params"];

const BUDGET_TYPE_LABELS: Record<string, string> = {
  fixed: "fixní cena",
  hourly: "hodinová sazba",
  unknown: "typ neuveden",
};

function statusLabel(status: string | null): string {
  if (!status) return "–";
  return status in JOB_STATUS_LABELS ? JOB_STATUS_LABELS[status as JobStatus] : status;
}

/** Plocha detailu: nadpis panelu a obsah, bez stínu – struktura nese hranice. */
function Panel({
  title,
  children,
  className,
}: {
  title: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <section className={`bg-card border-border rounded-xl border ${className ?? ""}`}>
      <h2 className="border-border border-b px-5 py-3 text-sm font-semibold">{title}</h2>
      <div className="p-5">{children}</div>
    </section>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="text-muted-foreground text-sm">{label}</dt>
      <dd className="text-right text-sm tabular-nums">{children}</dd>
    </div>
  );
}

async function JobDetail({ params }: { params: Params }) {
  const { db } = await requireOwner();
  const { id } = await params;
  const jobId = Number(id);
  if (!Number.isSafeInteger(jobId) || jobId < 1) notFound();

  const [job, analysis] = await Promise.all([getJob(db, jobId), getLatestAnalysis(db, jobId)]);
  if (!job) notFound();
  const externalUrl = safeExternalUrl(job.url);

  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/jobs"
        className="text-muted-foreground hover:text-foreground inline-flex w-fit items-center gap-1 text-sm"
      >
        <ChevronLeft className="size-4" aria-hidden="true" />
        Poptávky
      </Link>

      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex max-w-3xl min-w-0 flex-col gap-2">
          <h1 className="text-[26px] leading-tight font-bold tracking-tight text-balance">
            {job.title}
          </h1>
          <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <JobStatusBadge status={job.status} />
            <span>{job.source?.name ?? "neznámý zdroj"}</span>
            <span>zveřejněno {formatDateTime(job.posted_at ?? job.fetched_at)}</span>
            {job.duplicate_of ? (
              <Link
                href={`/jobs/${job.duplicate_of}`}
                className="text-signal underline-offset-4 hover:underline"
              >
                Duplicita poptávky #{job.duplicate_of}
              </Link>
            ) : null}
          </div>
        </div>
        {externalUrl ? (
          <a
            href={externalUrl}
            target="_blank"
            rel="noopener noreferrer"
            className="bg-signal text-signal-foreground hover:bg-signal/90 focus-visible:ring-signal/40 inline-flex h-9 items-center gap-2 rounded-lg px-3.5 text-sm font-medium outline-none focus-visible:ring-3"
          >
            Otevřít originál
            <ExternalLink className="size-4" aria-hidden="true" />
          </a>
        ) : null}
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <Panel title="Zadání">
          <p className="max-w-[70ch] text-[15px] leading-relaxed whitespace-pre-wrap">
            {job.description || "Popis chybí."}
          </p>
        </Panel>

        <div className="flex flex-col gap-6">
          <Panel title="Hodnocení">
            <div className="flex flex-col gap-6">
              <ScoreTrack finalScore={job.final_score} triageScore={job.triage_score} />
              <AiAssessment
                analysis={analysis}
                prefilterReason={job.prefilter_reason}
                analysisStatus={job.analysis_status}
              />
            </div>
          </Panel>

          <Panel title="Údaje">
            <dl className="divide-border -my-2 divide-y">
              <Fact label="Rozpočet">
                {formatBudget(job.budget_min, job.budget_max, job.currency, job.budget_type)}
                <span className="text-muted-foreground block text-xs">
                  {BUDGET_TYPE_LABELS[job.budget_type] ?? job.budget_type}
                </span>
              </Fact>
              <Fact label="Zdroj">{job.source?.name ?? "–"}</Fact>
              <Fact label="Zveřejněno">{formatDateTime(job.posted_at)}</Fact>
              <Fact label="Staženo">{formatDateTime(job.fetched_at)}</Fact>
              <Fact label="Jazyk">{job.language?.toUpperCase() ?? "–"}</Fact>
              <Fact label="Počet nabídek">{job.bids_count ?? "–"}</Fact>
            </dl>
          </Panel>

          <Panel title="Historie stavů">
            {job.events.length === 0 ? (
              <p className="text-muted-foreground text-sm">Stav se zatím neměnil.</p>
            ) : (
              <ol className="border-border flex flex-col gap-3 border-l pl-4">
                {job.events.map((event) => (
                  <li key={event.id} className="relative text-sm">
                    <span
                      aria-hidden="true"
                      className="bg-signal absolute top-1.5 -left-[21px] size-2 rounded-full"
                    />
                    <div>
                      {statusLabel(event.from_status)} na {statusLabel(event.to_status)}
                    </div>
                    <div className="text-muted-foreground text-xs">
                      {formatDateTime(event.created_at)}
                      {event.note ? `, ${event.note}` : ""}
                    </div>
                  </li>
                ))}
              </ol>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Načítám detail">
      <Skeleton className="h-4 w-24" />
      <Skeleton className="h-9 w-2/3" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_24rem]">
        <Skeleton className="h-96 w-full rounded-xl" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    </div>
  );
}

export default function JobDetailPage(props: PageProps<"/jobs/[id]">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <JobDetail params={props.params} />
    </Suspense>
  );
}
