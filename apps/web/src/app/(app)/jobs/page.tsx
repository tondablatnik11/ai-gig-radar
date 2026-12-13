import {
  JOB_LIST_PAGE_SIZE,
  getJobStats,
  listJobs,
  listSources,
  type JobStats,
} from "@gig-radar/core/db";
import { formatBudget, formatDateTime } from "@gig-radar/core/format";
import { JOB_STATUSES, JOB_STATUS_LABELS, JobStatusSchema } from "@gig-radar/core/schemas";
import { ChevronLeft, ChevronRight, FilePlus2, Search } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { JobStatusBadge } from "@/components/job-badges";
import { ScoreMark } from "@/components/score";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { requireOwner } from "@/lib/auth";
import { getServerEnv } from "@/lib/server-env";
import { cn } from "cn";

export const metadata: Metadata = { title: "Poptávky" };

type SearchParams = PageProps<"/jobs">["searchParams"];
type Sort = "recent" | "score";

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

const fieldClass =
  "border-input bg-card h-9 rounded-lg border px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30";

interface Filters {
  q: string;
  status: string | undefined;
  source: string | undefined;
  sort: Sort;
}

function hrefFor(filters: Filters, page = 1, overrides: Partial<Filters> = {}): string {
  const merged = { ...filters, ...overrides };
  const search = new URLSearchParams();
  if (merged.q) search.set("q", merged.q);
  if (merged.status) search.set("status", merged.status);
  if (merged.source) search.set("source", merged.source);
  if (merged.sort === "score") search.set("sort", "score");
  if (page > 1) search.set("page", String(page));
  const query = search.toString();
  return query ? `/jobs?${query}` : "/jobs";
}

function pluralJobs(count: number): string {
  if (count === 1) return "1 poptávka";
  if (count >= 2 && count <= 4) return `${count} poptávky`;
  return `${count} poptávek`;
}

/** Souhrnný pás: jedna plocha se čtyřmi čísly, ne čtyři samostatné karty. */
function StatsBand({ stats, threshold }: { stats: JobStats; threshold: number }) {
  const cells = [
    {
      value: stats.strong,
      label: "Silní kandidáti",
      hint: `skóre ${threshold} a víc`,
      href: "/jobs?sort=score",
      accent: true,
    },
    { value: stats.last24h, label: "Za 24 hodin", hint: "nově staženo" },
    { value: stats.pending, label: "Čeká na AI", hint: "vyhodnotí příští běh" },
    { value: stats.total, label: "Celkem", hint: "bez duplicit" },
  ];
  return (
    <div className="bg-card border-border grid grid-cols-2 overflow-hidden rounded-xl border lg:grid-cols-4">
      {cells.map((cell, index) => {
        const cellClass = cn(
          "flex flex-col gap-1 p-4",
          index % 2 === 1 && "border-l",
          index >= 2 && "border-t lg:border-t-0",
          index === 2 && "lg:border-l",
        );
        const body = (
          <>
            <span className="text-muted-foreground text-xs">{cell.label}</span>
            <span
              className={cn(
                "text-3xl leading-tight font-bold tracking-tight tabular-nums",
                cell.accent && cell.value > 0 ? "text-score-strong" : "text-foreground",
              )}
            >
              {cell.value}
            </span>
            <span className="text-muted-foreground text-xs">{cell.hint}</span>
          </>
        );
        return cell.href ? (
          <Link
            key={cell.label}
            href={cell.href}
            className={cn(
              cellClass,
              "hover:bg-muted/60 focus-visible:ring-ring/40 outline-none focus-visible:ring-3 focus-visible:ring-inset",
            )}
          >
            {body}
          </Link>
        ) : (
          <div key={cell.label} className={cellClass}>
            {body}
          </div>
        );
      })}
    </div>
  );
}

async function JobsResults({ searchParams }: { searchParams: SearchParams }) {
  const { db } = await requireOwner();
  const params = await searchParams;
  const threshold = getServerEnv().DISPLAY_THRESHOLD;

  const statusParsed = JobStatusSchema.safeParse(first(params.status));
  const filters: Filters = {
    q: first(params.q)?.trim() ?? "",
    status: statusParsed.success ? statusParsed.data : undefined,
    source: first(params.source) || undefined,
    sort: first(params.sort) === "score" ? "score" : "recent",
  };
  const page = Math.max(Number.parseInt(first(params.page) ?? "1", 10) || 1, 1);

  const [{ jobs, total }, sources, stats] = await Promise.all([
    listJobs(db, {
      q: filters.q,
      status: statusParsed.success ? statusParsed.data : undefined,
      sourceSlug: filters.source,
      sort: filters.sort,
      limit: JOB_LIST_PAGE_SIZE,
      offset: (page - 1) * JOB_LIST_PAGE_SIZE,
    }),
    listSources(db),
    getJobStats(db, threshold),
  ]);
  const pages = Math.max(Math.ceil(total / JOB_LIST_PAGE_SIZE), 1);
  const filtered = Boolean(filters.q || filters.status || filters.source);

  return (
    <div className="flex flex-col gap-6">
      <StatsBand stats={stats} threshold={threshold} />

      <div className="flex flex-col gap-3">
        <form className="flex flex-wrap items-center gap-2" role="search">
          <label className="relative w-full sm:w-80">
            <span className="sr-only">Hledat v poptávkách</span>
            <Search
              className="text-muted-foreground pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2"
              aria-hidden="true"
            />
            <input
              name="q"
              defaultValue={filters.q}
              placeholder="Hledat v názvu a popisu"
              className={cn(fieldClass, "w-full pl-9")}
            />
          </label>
          <select
            name="status"
            defaultValue={filters.status ?? ""}
            className={fieldClass}
            aria-label="Stav"
          >
            <option value="">Všechny stavy</option>
            {JOB_STATUSES.map((value) => (
              <option key={value} value={value}>
                {JOB_STATUS_LABELS[value]}
              </option>
            ))}
          </select>
          <select
            name="source"
            defaultValue={filters.source ?? ""}
            className={fieldClass}
            aria-label="Zdroj"
          >
            <option value="">Všechny zdroje</option>
            {sources.map((s) => (
              <option key={s.slug} value={s.slug}>
                {s.name}
              </option>
            ))}
          </select>
          {filters.sort === "score" ? <input type="hidden" name="sort" value="score" /> : null}
          <button type="submit" className={buttonVariants({ className: "h-9 px-3.5" })}>
            Filtrovat
          </button>
          {filtered ? (
            <Link
              href={hrefFor({ ...filters, q: "", status: undefined, source: undefined })}
              className={buttonVariants({ variant: "ghost", className: "h-9" })}
            >
              Zrušit filtry
            </Link>
          ) : null}
        </form>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-muted-foreground text-sm" aria-live="polite">
            {total === 0 ? "Žádné poptávky" : pluralJobs(total)}
            {pages > 1 ? `, strana ${page} z ${pages}` : ""}
          </p>
          <div
            className="bg-muted inline-flex rounded-lg p-0.5 text-sm"
            role="group"
            aria-label="Řazení"
          >
            {(
              [
                ["recent", "Nejnovější"],
                ["score", "Nejvyšší skóre"],
              ] as const
            ).map(([value, label]) => (
              <Link
                key={value}
                href={hrefFor(filters, 1, { sort: value })}
                aria-current={filters.sort === value ? "true" : undefined}
                className={cn(
                  "focus-visible:ring-ring/40 rounded-md px-3 py-1 outline-none focus-visible:ring-3",
                  filters.sort === value
                    ? "bg-card text-foreground font-medium shadow-xs"
                    : "text-muted-foreground hover:text-foreground",
                )}
              >
                {label}
              </Link>
            ))}
          </div>
        </div>
      </div>

      {jobs.length === 0 ? (
        <div className="border-border text-muted-foreground flex flex-col items-center gap-2 rounded-xl border border-dashed px-6 py-14 text-center text-sm">
          {filtered ? (
            <>
              <p>Filtrům neodpovídá žádná poptávka.</p>
              <Link
                href="/jobs"
                className="text-signal font-medium underline-offset-4 hover:underline"
              >
                Zobrazit všechny
              </Link>
            </>
          ) : (
            <p>Zatím tu nic není. Spusťte radar tlačítkem Spustit teď v panelu Radar.</p>
          )}
        </div>
      ) : (
        <div className="bg-card border-border overflow-hidden rounded-xl border">
          <div className="text-muted-foreground border-border hidden grid-cols-[3.5rem_minmax(0,1fr)_11rem_9rem] gap-x-5 border-b px-4 py-2 text-xs md:grid">
            <span className="text-center">Skóre</span>
            <span>Poptávka</span>
            <span className="text-right">Rozpočet</span>
            <span>Stav</span>
          </div>
          <ul className="divide-border divide-y">
            {jobs.map((job) => {
              const budget = formatBudget(
                job.budget_min,
                job.budget_max,
                job.currency,
                job.budget_type,
              );
              return (
                <li key={job.id}>
                  <Link
                    href={`/jobs/${job.id}`}
                    className="hover:bg-muted/50 focus-visible:bg-muted/60 grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-x-5 px-4 py-3.5 outline-none md:grid-cols-[3.5rem_minmax(0,1fr)_11rem_9rem]"
                  >
                    <ScoreMark
                      finalScore={job.final_score}
                      triageScore={job.triage_score}
                      analysisStatus={job.analysis_status}
                    />
                    <div className="flex min-w-0 flex-col gap-1">
                      <span className="line-clamp-2 text-[15px] leading-snug font-semibold">
                        {job.title}
                      </span>
                      <span className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
                        <span>{job.source.name}</span>
                        <span>{formatDateTime(job.posted_at ?? job.fetched_at)}</span>
                        {job.language ? <span>{job.language.toUpperCase()}</span> : null}
                        {job.bids_count !== null ? <span>{job.bids_count} nabídek</span> : null}
                        <span className="text-foreground/80 md:hidden">{budget}</span>
                      </span>
                      <JobStatusBadge status={job.status} className="mt-1 w-fit md:hidden" />
                    </div>
                    <div className="hidden text-right text-sm tabular-nums md:block">
                      <span className={budget === "neuvedeno" ? "text-muted-foreground" : ""}>
                        {budget}
                      </span>
                    </div>
                    <div className="hidden md:block">
                      <JobStatusBadge status={job.status} />
                    </div>
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      )}

      {pages > 1 ? (
        <nav className="flex items-center justify-between" aria-label="Stránkování">
          {page > 1 ? (
            <Link
              href={hrefFor(filters, page - 1)}
              className={buttonVariants({ variant: "outline" })}
            >
              <ChevronLeft aria-hidden="true" />
              Předchozí
            </Link>
          ) : (
            <span />
          )}
          {page < pages ? (
            <Link
              href={hrefFor(filters, page + 1)}
              className={buttonVariants({ variant: "outline" })}
            >
              Další
              <ChevronRight aria-hidden="true" />
            </Link>
          ) : null}
        </nav>
      ) : null}
    </div>
  );
}

function JobsSkeleton() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Načítám poptávky">
      <Skeleton className="h-[106px] w-full rounded-xl" />
      <Skeleton className="h-9 w-full max-w-2xl" />
      <div className="bg-card border-border flex flex-col divide-y rounded-xl border">
        {Array.from({ length: 7 }, (_, i) => (
          <div key={i} className="flex items-center gap-5 px-4 py-4">
            <Skeleton className="h-8 w-10" />
            <div className="flex flex-1 flex-col gap-2">
              <Skeleton className="h-4 w-3/5" />
              <Skeleton className="h-3 w-2/5" />
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export default function JobsPage(props: PageProps<"/jobs">) {
  return (
    <div className="flex flex-col gap-6">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="text-[28px] leading-tight font-bold tracking-tight">Poptávky</h1>
          <p className="text-muted-foreground max-w-xl text-sm">
            Freelance poptávky ze všech zdrojů s AI hodnocením. Radar je stahuje každou hodinu.
          </p>
        </div>
        <Link href="/import" className={buttonVariants({ variant: "outline", className: "h-9" })}>
          <FilePlus2 aria-hidden="true" />
          Přidat ručně
        </Link>
      </header>
      <Suspense fallback={<JobsSkeleton />}>
        <JobsResults searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}
