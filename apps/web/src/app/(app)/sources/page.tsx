import { listSourcesWithStats } from "@gig-radar/core/db";
import { formatDateTime } from "@gig-radar/core/format";
import { AlertTriangle, CheckCircle2, CircleDashed } from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { SourceToggle } from "@/components/job-controls";
import { PageHeader, Panel } from "@/components/panel";
import { Skeleton } from "@/components/ui/skeleton";
import { requireOwner } from "@/lib/auth";
import { getServerEnv } from "@/lib/server-env";

export const metadata: Metadata = { title: "Zdroje" };

const TYPE_LABELS: Record<string, string> = {
  html: "Web (HTML)",
  api: "Veřejné API",
  rss: "RSS",
  email: "E-mail",
  manual: "Ruční import",
  mock: "Testovací",
};

const DESCRIPTIONS: Record<string, string> = {
  webtrh: "Český trh poptávek; výpis a detail veřejných poptávek.",
  freelancer: "Aktivní projekty z veřejného API, hledané podle vašich dovedností.",
  himalayas: "Remote nabídky typu Contractor.",
  algora: "Open-source bounty na GitHubu (placené úkoly v kódu).",
  manual: "Poptávky uložené bookmarkletem nebo přes Import.",
};

function StatusIcon({ status }: { status: string | null }) {
  if (status === "ok" || status === "not_modified")
    return (
      <span className="text-score-strong inline-flex items-center gap-1.5 text-xs font-medium">
        <CheckCircle2 className="size-3.5" aria-hidden="true" />v pořádku
      </span>
    );
  if (status === "partial")
    return (
      <span className="text-score-mid inline-flex items-center gap-1.5 text-xs font-medium">
        <AlertTriangle className="size-3.5" aria-hidden="true" />
        částečně
      </span>
    );
  if (status === "failed" || status === "blocked")
    return (
      <span className="text-score-bad inline-flex items-center gap-1.5 text-xs font-medium">
        <AlertTriangle className="size-3.5" aria-hidden="true" />
        {status === "blocked" ? "zablokováno" : "chyba"}
      </span>
    );
  return (
    <span className="text-muted-foreground inline-flex items-center gap-1.5 text-xs">
      <CircleDashed className="size-3.5" aria-hidden="true" />
      {status ?? "zatím neběžel"}
    </span>
  );
}

/** Stav Premium přihlášení webtrhu z http_cache zdroje. */
function PremiumNote({ cache }: { cache: unknown }) {
  const record =
    cache && typeof cache === "object" && !Array.isArray(cache)
      ? (cache as Record<string, unknown>)
      : {};
  const locked = Array.isArray(record.locked) ? record.locked.length : 0;
  const state = typeof record.premium === "string" ? record.premium : "off";
  if (state === "ok") {
    return (
      <p className="text-score-strong mt-2 text-xs font-medium">
        Premium přihlášení funguje{locked > 0 ? `, ${locked} zamčených čeká na stažení` : ""}.
      </p>
    );
  }
  if (state === "expired") {
    return (
      <p className="text-score-bad bg-score-bad/8 mt-2 max-w-md rounded-md px-2 py-1 text-xs">
        Přihlášení k Premium vypršelo, {locked} poptávek zůstává zamčených. Obnovte secret
        WEBTRH_COOKIE na GitHubu.
      </p>
    );
  }
  return (
    <p className="text-score-mid mt-2 max-w-md text-xs">
      Premium není nastavené{locked > 0 ? `: ${locked} poptávek má zamčený popis` : ""}. Popis
      stáhne radar po uložení secretu WEBTRH_COOKIE.
    </p>
  );
}

async function SourcesTable() {
  const { db } = await requireOwner();
  const { DISPLAY_THRESHOLD } = getServerEnv();
  const sources = (await listSourcesWithStats(db, DISPLAY_THRESHOLD)).filter(
    (source) => source.type !== "mock",
  );
  return (
    <div className="bg-card border-border overflow-x-auto rounded-xl border">
      <table className="w-full min-w-[52rem] text-sm">
        <thead>
          <tr className="border-border text-muted-foreground border-b text-left text-xs">
            <th className="px-5 py-3 font-medium">Zdroj</th>
            <th className="px-3 py-3 font-medium">Poslední běh</th>
            <th className="px-3 py-3 text-right font-medium">7 dní</th>
            <th className="px-3 py-3 text-right font-medium">Silné</th>
            <th className="px-3 py-3 text-right font-medium">Celkem</th>
            <th className="px-5 py-3 text-right font-medium">Zapnuto</th>
          </tr>
        </thead>
        <tbody className="divide-border divide-y">
          {sources.map((source) => (
            <tr key={source.id} className={source.enabled ? "" : "opacity-60"}>
              <td className="px-5 py-3 align-top">
                <Link
                  href={`/jobs?source=${source.slug}`}
                  className="font-medium underline-offset-4 hover:underline"
                >
                  {source.name}
                </Link>
                <div className="text-muted-foreground text-xs">
                  {TYPE_LABELS[source.type] ?? source.type}
                  {source.language ? `, jazyk ${source.language.toUpperCase()}` : ""}
                </div>
                {DESCRIPTIONS[source.slug] ? (
                  <div className="text-muted-foreground mt-1 max-w-md text-xs">
                    {DESCRIPTIONS[source.slug]}
                  </div>
                ) : null}
                {source.slug === "webtrh" ? <PremiumNote cache={source.http_cache} /> : null}
                {source.last_status === "failed" && source.last_error ? (
                  <p className="text-score-bad bg-score-bad/8 mt-2 max-w-md rounded-md px-2 py-1 text-xs break-words">
                    {source.last_error.slice(0, 240)}
                  </p>
                ) : null}
              </td>
              <td className="px-3 py-3 align-top">
                {source.type === "manual" ? (
                  <span className="text-muted-foreground text-xs">ručně</span>
                ) : (
                  <div className="flex flex-col gap-0.5">
                    <StatusIcon status={source.last_status} />
                    <span className="text-muted-foreground text-xs tabular-nums">
                      {formatDateTime(source.last_run_at)}
                    </span>
                    {source.error_count > 0 ? (
                      <span className="text-score-bad text-xs">{source.error_count}× po sobě</span>
                    ) : null}
                  </div>
                )}
              </td>
              <td className="px-3 py-3 text-right align-top tabular-nums">{source.jobsWeek}</td>
              <td className="px-3 py-3 text-right align-top font-semibold tabular-nums">
                {source.jobsStrong}
              </td>
              <td className="px-3 py-3 text-right align-top tabular-nums">{source.jobsTotal}</td>
              <td className="px-5 py-3 text-right align-top">
                {source.type === "manual" ? null : (
                  <SourceToggle sourceId={source.id} enabled={source.enabled} name={source.name} />
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export default function SourcesPage() {
  return (
    <div className="flex flex-col gap-6">
      <PageHeader
        title="Zdroje"
        description="Odkud radar každou hodinu stahuje poptávky. Vypnutý zdroj se při dalším běhu přeskočí."
      />
      <Suspense fallback={<Skeleton className="h-80 w-full rounded-xl" />}>
        <SourcesTable />
      </Suspense>
      <div className="grid gap-6 lg:grid-cols-2">
        <Panel title="Portály bez veřejného přístupu">
          <div className="flex flex-col gap-2 text-sm leading-relaxed">
            <p>
              Tyhle portály radar neprochází, protože to jejich pravidla nebo technika nedovolí:
            </p>
            <ul className="text-muted-foreground flex list-disc flex-col gap-1 pl-5">
              <li>Upwork: robots.txt zakazuje výpis zakázek, RSS je zrušené.</li>
              <li>PeoplePerHour: serverům, na kterých radar běží, vrací ochranu proti botům.</li>
              <li>Useme: podmínky výslovně zakazují automatické stahování.</li>
              <li>Freelance.cz: projekty se načítají jen přes neveřejné API aplikace.</li>
              <li>Poptávky.cz: popis vidí jen registrovaní dodavatelé.</li>
              <li>Fiverr: nemá burzu poptávek, zákazníci si vybírají hotové služby.</li>
            </ul>
            <p className="text-muted-foreground">
              Zajímavou poptávku z nich uložíte bookmarkletem na stránce{" "}
              <Link href="/import" className="text-signal underline-offset-4 hover:underline">
                Import
              </Link>
              . AI ji vyhodnotí stejně jako ostatní.
            </p>
          </div>
        </Panel>
        <Panel title="Pravidla sběru">
          <ul className="text-muted-foreground flex list-disc flex-col gap-1.5 pl-5 text-sm leading-relaxed">
            <li>Jen veřejné stránky a oficiální API, vždy podle robots.txt.</li>
            <li>Mezi dotazy na stejný web je pauza několik sekund.</li>
            <li>Starší poptávky se přeskakují, každou vidí AI jen jednou.</li>
            <li>Po 3 chybách za sebou se zdroj zobrazí červeně, radar jede dál.</li>
          </ul>
        </Panel>
      </div>
    </div>
  );
}
