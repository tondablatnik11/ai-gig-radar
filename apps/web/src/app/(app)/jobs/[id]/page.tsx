import { getJob, getLatestAnalysis } from "@gig-radar/core/db";
import { formatBudget, formatDateTime } from "@gig-radar/core/format";
import { JOB_STATUS_LABELS, type JobStatus } from "@gig-radar/core/schemas";
import { safeExternalUrl } from "@gig-radar/core/url";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { AiAssessment } from "@/components/ai-assessment";
import { AnalysisBadge, JobStatusBadge } from "@/components/job-badges";
import { buttonVariants } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Separator } from "@/components/ui/separator";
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

function MetaItem({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-0.5">
      <dt className="text-muted-foreground text-xs">{label}</dt>
      <dd className="text-sm">{children}</dd>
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
      <div className="flex flex-col gap-2">
        <Link href="/jobs" className="text-muted-foreground hover:text-foreground text-sm">
          ← Zpět na poptávky
        </Link>
        <h1 className="text-2xl font-semibold tracking-tight">{job.title}</h1>
        <div className="flex flex-wrap items-center gap-2">
          <JobStatusBadge status={job.status} />
          <AnalysisBadge
            status={job.analysis_status}
            score={job.final_score}
            triageScore={job.triage_score}
          />
          {job.duplicate_of ? (
            <Link
              href={`/jobs/${job.duplicate_of}`}
              className="text-muted-foreground text-xs underline-offset-4 hover:underline"
            >
              Duplicita poptávky #{job.duplicate_of}
            </Link>
          ) : null}
        </div>
      </div>

      <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
        <Card>
          <CardHeader>
            <CardTitle>Zadání</CardTitle>
            <CardDescription>Text tak, jak ho stáhl zdroj {job.source?.name}.</CardDescription>
          </CardHeader>
          <CardContent>
            <p className="text-sm leading-relaxed whitespace-pre-wrap">
              {job.description || "Popis chybí."}
            </p>
          </CardContent>
        </Card>

        <div className="flex flex-col gap-6">
          <Card>
            <CardContent>
              <dl className="flex flex-col gap-3">
                <MetaItem label="Rozpočet">
                  {formatBudget(job.budget_min, job.budget_max, job.currency, job.budget_type)}
                  <span className="text-muted-foreground">
                    {" "}
                    ({BUDGET_TYPE_LABELS[job.budget_type] ?? job.budget_type})
                  </span>
                </MetaItem>
                <MetaItem label="Zdroj">{job.source?.name ?? "–"}</MetaItem>
                <MetaItem label="Zveřejněno">{formatDateTime(job.posted_at)}</MetaItem>
                <MetaItem label="Staženo">{formatDateTime(job.fetched_at)}</MetaItem>
                <MetaItem label="Jazyk">{job.language?.toUpperCase() ?? "–"}</MetaItem>
                <MetaItem label="Počet nabídek">{job.bids_count ?? "–"}</MetaItem>
              </dl>
              {externalUrl ? (
                <>
                  <Separator className="my-4" />
                  <a
                    href={externalUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={buttonVariants({
                      variant: "outline",
                      size: "sm",
                      className: "w-full",
                    })}
                  >
                    Otevřít originál ↗
                  </a>
                </>
              ) : null}
            </CardContent>
          </Card>

          <AiAssessment
            analysis={analysis}
            prefilterReason={job.prefilter_reason}
            analysisStatus={job.analysis_status}
          />

          <Card>
            <CardHeader>
              <CardTitle>Historie stavů</CardTitle>
            </CardHeader>
            <CardContent>
              {job.events.length === 0 ? (
                <p className="text-muted-foreground text-sm">Stav se zatím neměnil.</p>
              ) : (
                <ol className="flex flex-col gap-2">
                  {job.events.map((event) => (
                    <li key={event.id} className="text-sm">
                      <span className="text-muted-foreground text-xs">
                        {formatDateTime(event.created_at)}
                      </span>
                      <div>
                        {statusLabel(event.from_status)} → {statusLabel(event.to_status)}
                      </div>
                      {event.note ? (
                        <div className="text-muted-foreground text-xs">{event.note}</div>
                      ) : null}
                    </li>
                  ))}
                </ol>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Načítám detail">
      <Skeleton className="h-4 w-32" />
      <Skeleton className="h-8 w-2/3" />
      <div className="grid gap-6 lg:grid-cols-[1fr_18rem]">
        <Skeleton className="h-80 w-full" />
        <Skeleton className="h-80 w-full" />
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
