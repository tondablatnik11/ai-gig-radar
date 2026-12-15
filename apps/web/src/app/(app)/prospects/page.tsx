import {
  getLatestProfile,
  getRegionStats,
  listProspectRegions,
  listProspects,
  readRegionCursor,
  type BusinessRow,
} from "@gig-radar/core/db";
import { BUSINESS_CATEGORIES, BUSINESS_STATUSES } from "@gig-radar/core/schemas";
import { Globe, GlobeLock } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { EmptyState, PageHeader } from "@/components/panel";
import { RegionToggle } from "@/components/prospect-controls";
import { CATEGORY_LABELS, PROSPECT_STATUS_LABELS } from "@/components/prospect-labels";
import { scoreBand } from "@/components/score";
import { buttonVariants } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { requireOwner } from "@/lib/auth";
import { cn } from "cn";

export const metadata: Metadata = { title: "Klienti" };

type SearchParams = PageProps<"/prospects">["searchParams"];

const PAGE_LIMIT = 100;

const fieldClass =
  "border-input bg-card h-9 rounded-lg border px-3 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/30";

function first(value: string | string[] | undefined): string | undefined {
  return Array.isArray(value) ? value[0] : value;
}

function oneOf<T extends string>(list: readonly T[], value: string | undefined): T | undefined {
  return value && (list as readonly string[]).includes(value) ? (value as T) : undefined;
}

const SCORE_TEXT = {
  strong: "text-score-strong",
  mid: "text-score-mid",
  low: "text-score-low",
} as const;

/** Upozornění, když podpis pod zprávami ještě není vyplněný. */
async function SignatureBanner() {
  const { db } = await requireOwner();
  const profile = await getLatestProfile(db);
  const signature = profile?.data.outreach.signature;
  const empty = !signature || Object.values(signature).every((value) => value.trim() === "");
  if (!empty) return null;
  return (
    <p className="border-border bg-card flex flex-wrap items-center justify-between gap-3 rounded-xl border px-5 py-3 text-sm">
      Doplňte podpis – bez něj končí připravené zprávy bez jména a kontaktu.
      <Link href="/prospects/settings" className={buttonVariants({ variant: "outline" })}>
        Doplnit podpis
      </Link>
    </p>
  );
}

/** Pás krajů: zapnuté napřed, u každého postup sběru a výsledky. */
async function RegionBand() {
  const { db } = await requireOwner();
  const [regions, stats] = await Promise.all([listProspectRegions(db), getRegionStats(db)]);
  const sorted = [...regions].sort(
    (a, b) => Number(b.enabled) - Number(a.enabled) || a.priority - b.priority,
  );
  const active = sorted.filter((region) => region.enabled || stats.has(region.code));
  const inactive = sorted.filter((region) => !region.enabled && !stats.has(region.code));
  return (
    <div className="flex flex-col gap-3">
      <div className="bg-card border-border overflow-x-auto rounded-xl border">
        <table className="w-full min-w-[40rem] text-sm">
          <thead>
            <tr className="border-border text-muted-foreground border-b text-left text-xs">
              <th className="px-5 py-2.5 font-medium">Kraj</th>
              <th className="px-3 py-2.5 text-right font-medium">Podniků</th>
              <th className="px-3 py-2.5 text-right font-medium">Prověřeno</th>
              <th className="px-3 py-2.5 text-right font-medium">K oslovení</th>
              <th className="px-3 py-2.5 text-right font-medium">Osloveno</th>
              <th className="px-5 py-2.5 text-right font-medium">Zapnuto</th>
            </tr>
          </thead>
          <tbody className="divide-border divide-y">
            {active.map((region) => {
              const row = stats.get(region.code);
              const pending = readRegionCursor(region.cursor).pendingDistricts.length;
              return (
                <tr key={region.code} className={region.enabled ? "" : "opacity-60"}>
                  <td className="px-5 py-2.5">
                    <Link
                      href={`/prospects?region=${region.code}`}
                      className="font-medium underline-offset-4 hover:underline"
                    >
                      {region.name}
                    </Link>
                    <div className="text-muted-foreground text-xs">
                      {pending > 0
                        ? `sběr pokračuje, zbývá ${pending} obvodů`
                        : region.last_collected_at
                          ? "sebráno celé"
                          : "čeká na první sběr"}
                    </div>
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{row?.collected ?? 0}</td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{row?.audited ?? 0}</td>
                  <td className="px-3 py-2.5 text-right font-semibold tabular-nums">
                    {row?.leads ?? 0}
                  </td>
                  <td className="px-3 py-2.5 text-right tabular-nums">{row?.contacted ?? 0}</td>
                  <td className="px-5 py-2.5 text-right">
                    <RegionToggle code={region.code} name={region.name} enabled={region.enabled} />
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {inactive.length > 0 ? (
        <details className="text-sm">
          <summary className="text-muted-foreground hover:text-foreground cursor-pointer">
            Další kraje ({inactive.length})
          </summary>
          <ul className="mt-2 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {inactive.map((region) => (
              <li
                key={region.code}
                className="bg-card border-border flex items-center justify-between gap-3 rounded-lg border px-3 py-2"
              >
                <span>{region.name}</span>
                <RegionToggle code={region.code} name={region.name} enabled={region.enabled} />
              </li>
            ))}
          </ul>
        </details>
      ) : null}
    </div>
  );
}

function OpportunityMark({ business }: { business: BusinessRow }) {
  const score = business.opportunity_score;
  if (score === null) {
    return (
      <div className="flex w-14 flex-col items-center gap-0.5">
        <span className="text-muted-foreground/60 text-xl leading-none font-semibold">–</span>
        <span className="text-muted-foreground text-[11px]">
          {business.last_audit_at ? "bez AI" : "čeká"}
        </span>
      </div>
    );
  }
  return (
    <div className="flex w-14 flex-col items-center gap-0.5">
      <span
        className={cn("text-2xl leading-none font-bold tabular-nums", SCORE_TEXT[scoreBand(score)])}
      >
        {score}
      </span>
      <span className="text-muted-foreground text-[11px]">příležitost</span>
    </div>
  );
}

async function ProspectList({ searchParams }: { searchParams: SearchParams }) {
  const { db } = await requireOwner();
  const params = await searchParams;
  const filters = {
    region: first(params.region)?.match(/^CZ-\d{2}$/) ? first(params.region) : undefined,
    category: oneOf(BUSINESS_CATEGORIES, first(params.category)),
    status: oneOf(BUSINESS_STATUSES, first(params.status)),
    noWebsite: first(params.web) === "none",
    minScore: Number.parseInt(first(params.min) ?? "", 10) || undefined,
  };
  const [businesses, regions] = await Promise.all([
    listProspects(db, { ...filters, limit: PAGE_LIMIT }),
    listProspectRegions(db),
  ]);
  const regionName = new Map(regions.map((region) => [region.code, region.name]));
  const filtered = Boolean(
    filters.region || filters.category || filters.status || filters.noWebsite || filters.minScore,
  );

  return (
    <div className="flex flex-col gap-3">
      <form className="flex flex-wrap items-center gap-2" aria-label="Filtry podniků">
        <select
          name="region"
          defaultValue={filters.region ?? ""}
          className={fieldClass}
          aria-label="Kraj"
        >
          <option value="">Všechny kraje</option>
          {regions.map((region) => (
            <option key={region.code} value={region.code}>
              {region.name}
            </option>
          ))}
        </select>
        <select
          name="category"
          defaultValue={filters.category ?? ""}
          className={fieldClass}
          aria-label="Obor"
        >
          <option value="">Všechny obory</option>
          {BUSINESS_CATEGORIES.map((value) => (
            <option key={value} value={value}>
              {CATEGORY_LABELS[value]}
            </option>
          ))}
        </select>
        <select
          name="status"
          defaultValue={filters.status ?? ""}
          className={fieldClass}
          aria-label="Stav"
        >
          <option value="">Všechny stavy</option>
          {BUSINESS_STATUSES.map((value) => (
            <option key={value} value={value}>
              {PROSPECT_STATUS_LABELS[value]}
            </option>
          ))}
        </select>
        <select
          name="min"
          defaultValue={filters.minScore ? String(filters.minScore) : ""}
          className={fieldClass}
          aria-label="Minimální skóre"
        >
          <option value="">Jakékoli skóre</option>
          <option value="70">70 a víc</option>
          <option value="90">90 a víc</option>
        </select>
        <label className="flex items-center gap-2 text-sm">
          <input
            type="checkbox"
            name="web"
            value="none"
            defaultChecked={filters.noWebsite}
            className="accent-signal size-4"
          />
          Bez webu
        </label>
        <button type="submit" className={buttonVariants({ className: "h-9 px-3.5" })}>
          Filtrovat
        </button>
        {filtered ? (
          <Link
            href="/prospects"
            className={buttonVariants({ variant: "ghost", className: "h-9" })}
          >
            Zrušit filtry
          </Link>
        ) : null}
      </form>

      <p className="text-muted-foreground text-sm" aria-live="polite">
        {businesses.length === 0
          ? "Žádné podniky"
          : businesses.length >= PAGE_LIMIT
            ? `Prvních ${PAGE_LIMIT} podniků podle skóre`
            : `${businesses.length} podniků`}
      </p>

      {businesses.length === 0 ? (
        <EmptyState>
          {filtered
            ? "Filtrům neodpovídá žádný podnik."
            : "Zatím žádné podniky. Sběr běží každé 3 hodiny."}
        </EmptyState>
      ) : (
        <div className="bg-card border-border overflow-hidden rounded-xl border">
          <ul className="divide-border divide-y">
            {businesses.map((business) => (
              <li key={business.id}>
                <Link
                  href={`/prospects/${business.id}`}
                  className="hover:bg-muted/50 focus-visible:bg-muted/60 grid grid-cols-[3.5rem_minmax(0,1fr)] items-center gap-x-5 px-4 py-3 outline-none md:grid-cols-[3.5rem_minmax(0,1fr)_10rem]"
                >
                  <OpportunityMark business={business} />
                  <div className="flex min-w-0 flex-col gap-1">
                    <span className="truncate text-[15px] leading-snug font-semibold">
                      {business.name}
                    </span>
                    <span className="text-muted-foreground flex flex-wrap gap-x-3 gap-y-0.5 text-xs">
                      <span>
                        {CATEGORY_LABELS[business.category as keyof typeof CATEGORY_LABELS] ??
                          business.category}
                      </span>
                      <span>
                        {business.municipality ??
                          business.district ??
                          regionName.get(business.region_code)}
                      </span>
                      <span className="inline-flex items-center gap-1">
                        {business.website ? (
                          <>
                            <Globe className="size-3" aria-hidden="true" />
                            má web
                          </>
                        ) : (
                          <>
                            <GlobeLock className="size-3" aria-hidden="true" />
                            bez webu
                          </>
                        )}
                      </span>
                    </span>
                    {business.top_finding ? (
                      <span className="text-foreground/80 line-clamp-1 text-xs">
                        {business.top_finding}
                      </span>
                    ) : null}
                  </div>
                  <span className="text-muted-foreground hidden text-right text-xs md:block">
                    {PROSPECT_STATUS_LABELS[
                      business.status as keyof typeof PROSPECT_STATUS_LABELS
                    ] ?? business.status}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </div>
      )}
      <p className="text-muted-foreground text-xs">
        Data podniků: ©{" "}
        <a
          href="https://www.openstreetmap.org/copyright"
          className="underline-offset-4 hover:underline"
          target="_blank"
          rel="noreferrer"
        >
          přispěvatelé OpenStreetMap
        </a>
        , licence ODbL.
      </p>
    </div>
  );
}

export default function ProspectsPage(props: PageProps<"/prospects">) {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Klienti"
        description="Místní podniky, kterým by pomohl nový nebo lepší web. Aplikace nic neodesílá – zprávu pošlete sami."
        actions={
          <Link href="/prospects/settings" className={buttonVariants({ variant: "outline" })}>
            Balíčky a podpis
          </Link>
        }
      />
      <Suspense fallback={null}>
        <SignatureBanner />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-40 w-full rounded-xl" />}>
        <RegionBand />
      </Suspense>
      <Suspense fallback={<Skeleton className="h-96 w-full rounded-xl" />}>
        <ProspectList searchParams={props.searchParams} />
      </Suspense>
    </div>
  );
}
