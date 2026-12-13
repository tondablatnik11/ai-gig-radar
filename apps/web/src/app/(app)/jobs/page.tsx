import { JOB_LIST_PAGE_SIZE, listJobs, listSources } from "@gig-radar/core/db";
import { formatBudget, formatDateTime } from "@gig-radar/core/format";
import { JOB_STATUSES, JOB_STATUS_LABELS, JobStatusSchema } from "@gig-radar/core/schemas";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { AnalysisBadge, JobStatusBadge } from "@/components/job-badges";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from "@/components/ui/table";
import { requireOwner } from "@/lib/auth";
import { RunNowButton } from "./run-now-button";

export const metadata: Metadata = { title: "Poptávky" };

type SearchParams = PageProps<"/jobs">["searchParams"];

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const selectClass =
  "border-input bg-background h-8 rounded-lg border px-2.5 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring/50 dark:bg-input/30";

async function JobsResults({ searchParams }: { searchParams: SearchParams }) {
  const { db } = await requireOwner();
  const params = await searchParams;

  const q = first(params.q)?.trim() ?? "";
  const statusParsed = JobStatusSchema.safeParse(first(params.status));
  const status = statusParsed.success ? statusParsed.data : undefined;
  const source = first(params.source) || undefined;
  const page = Math.max(Number.parseInt(first(params.page) ?? "1", 10) || 1, 1);

  const [{ jobs, total }, sources] = await Promise.all([
    listJobs(db, {
      q,
      status,
      sourceSlug: source,
      limit: JOB_LIST_PAGE_SIZE,
      offset: (page - 1) * JOB_LIST_PAGE_SIZE,
    }),
    listSources(db),
  ]);
  const pages = Math.max(Math.ceil(total / JOB_LIST_PAGE_SIZE), 1);

  const pageHref = (target: number) => {
    const search = new URLSearchParams();
    if (q) search.set("q", q);
    if (status) search.set("status", status);
    if (source) search.set("source", source);
    if (target > 1) search.set("page", String(target));
    const query = search.toString();
    return query ? `/jobs?${query}` : "/jobs";
  };

  return (
    <div className="flex flex-col gap-4">
      <form className="flex flex-wrap items-end gap-2" role="search">
        <Input
          name="q"
          defaultValue={q}
          placeholder="Hledat v názvu a popisu…"
          className="w-full sm:w-72"
          aria-label="Fulltext"
        />
        <select name="status" defaultValue={status ?? ""} className={selectClass} aria-label="Stav">
          <option value="">Všechny stavy</option>
          {JOB_STATUSES.map((value) => (
            <option key={value} value={value}>
              {JOB_STATUS_LABELS[value]}
            </option>
          ))}
        </select>
        <select
          name="source"
          defaultValue={source ?? ""}
          className={selectClass}
          aria-label="Zdroj"
        >
          <option value="">Všechny zdroje</option>
          {sources.map((s) => (
            <option key={s.slug} value={s.slug}>
              {s.name}
            </option>
          ))}
        </select>
        <Button type="submit" size="sm">
          Filtrovat
        </Button>
        {q || status || source ? (
          <Link href="/jobs" className={buttonVariants({ variant: "ghost", size: "sm" })}>
            Zrušit filtry
          </Link>
        ) : null}
      </form>

      <p className="text-muted-foreground text-sm">
        {total === 0 ? "Žádné poptávky" : `Nalezeno ${total} poptávek`}
        {pages > 1 ? ` · strana ${page} z ${pages}` : ""}
      </p>

      {jobs.length === 0 ? (
        <div className="text-muted-foreground rounded-lg border border-dashed p-10 text-center text-sm">
          {q || status || source
            ? "Filtrům neodpovídá žádná poptávka."
            : "Zatím tu nic není. Spusťte `pnpm radar:run --source=mock --no-ai`."}
        </div>
      ) : (
        <div className="rounded-lg border">
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Poptávka</TableHead>
                <TableHead className="hidden md:table-cell">Rozpočet</TableHead>
                <TableHead className="hidden lg:table-cell">Zveřejněno</TableHead>
                <TableHead>Stav</TableHead>
                <TableHead className="hidden sm:table-cell">AI</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {jobs.map((job) => (
                <TableRow key={job.id}>
                  <TableCell className="max-w-md whitespace-normal">
                    <Link href={`/jobs/${job.id}`} className="font-medium hover:underline">
                      {job.title}
                    </Link>
                    <div className="text-muted-foreground mt-0.5 text-xs">
                      {job.source.name}
                      {job.language ? ` · ${job.language.toUpperCase()}` : ""}
                      {job.bids_count !== null ? ` · ${job.bids_count} nabídek` : ""}
                    </div>
                  </TableCell>
                  <TableCell className="hidden md:table-cell">
                    {formatBudget(job.budget_min, job.budget_max, job.currency, job.budget_type)}
                  </TableCell>
                  <TableCell className="hidden lg:table-cell">
                    {formatDateTime(job.posted_at ?? job.fetched_at)}
                  </TableCell>
                  <TableCell>
                    <JobStatusBadge status={job.status} />
                  </TableCell>
                  <TableCell className="hidden sm:table-cell">
                    <AnalysisBadge
                      status={job.analysis_status}
                      score={job.final_score}
                      triageScore={job.triage_score}
                    />
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      )}

      {pages > 1 ? (
        <nav className="flex items-center justify-between" aria-label="Stránkování">
          {page > 1 ? (
            <Link
              href={pageHref(page - 1)}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              ← Předchozí
            </Link>
          ) : (
            <span />
          )}
          {page < pages ? (
            <Link
              href={pageHref(page + 1)}
              className={buttonVariants({ variant: "outline", size: "sm" })}
            >
              Další →
            </Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}

function JobsSkeleton() {
  return (
    <div className="flex flex-col gap-3" aria-busy="true" aria-label="Načítám poptávky">
      <Skeleton className="h-8 w-full max-w-xl" />
      <Skeleton className="h-4 w-40" />
      {Array.from({ length: 6 }, (_, i) => (
        <Skeleton key={i} className="h-12 w-full" />
      ))}
    </div>
  );
}

export default function JobsPage(props: PageProps<"/jobs">) {
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-start justify-between gap-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight">Poptávky</h1>
          <p className="text-muted-foreground text-sm">
            Poptávky ze všech zdrojů s AI triáží. Sběr běží každou hodinu.
          </p>
        </div>
        <RunNowButton />
      </div>
      <Suspense fallback={<JobsSkeleton />}>
        <JobsResults searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}
