import { ProspectOutputSchema, type ProspectOutput } from "@gig-radar/core/agents/prospect-schema";
import { getProspect } from "@gig-radar/core/db";
import { formatDateTime } from "@gig-radar/core/format";
import {
  CHECK_IDS,
  SOCIAL_NETWORKS,
  type AuditCheck,
  type CheckStatus,
  type PageSpeedResult,
} from "@gig-radar/core/schemas";
import { safeExternalUrl } from "@gig-radar/core/url";
import {
  ChevronLeft,
  CircleCheck,
  CircleMinus,
  CircleX,
  ExternalLink,
  TriangleAlert,
} from "lucide-react";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Suspense } from "react";
import { CopyButton } from "@/components/job-controls";
import { Panel } from "@/components/panel";
import { ProspectNotes, ProspectStatusSelect, RequeueButton } from "@/components/prospect-controls";
import { CATEGORY_LABELS, CHECK_LABELS, CHECK_STATUS_LABELS } from "@/components/prospect-labels";
import { scoreBand } from "@/components/score";
import { Skeleton } from "@/components/ui/skeleton";
import { requireOwner } from "@/lib/auth";
import { cn } from "cn";

export const metadata: Metadata = { title: "Detail podniku" };

type Params = PageProps<"/prospects/[id]">["params"];

const STATUS_ORDER: Record<CheckStatus, number> = { fail: 0, warn: 1, pass: 2, na: 3 };

const STATUS_ICON = {
  fail: { Icon: CircleX, className: "text-destructive" },
  warn: { Icon: TriangleAlert, className: "text-score-mid" },
  pass: { Icon: CircleCheck, className: "text-score-strong" },
  na: { Icon: CircleMinus, className: "text-muted-foreground" },
} as const;

const SCORE_TEXT = {
  strong: "text-score-strong",
  mid: "text-score-mid",
  low: "text-score-low",
} as const;

/** Kontroly z JSON auditu – neznámá id a stavy (starší verze) se přeskočí. */
function readChecks(json: unknown): AuditCheck[] {
  if (!Array.isArray(json)) return [];
  return json.filter(
    (item): item is AuditCheck =>
      typeof item === "object" &&
      item !== null &&
      (CHECK_IDS as readonly string[]).includes((item as AuditCheck).id) &&
      (item as AuditCheck).status in STATUS_ORDER,
  );
}

function readPageSpeed(json: unknown): PageSpeedResult | null {
  if (typeof json !== "object" || json === null) return null;
  const value = json as Partial<PageSpeedResult>;
  return typeof value.performance === "number" &&
    typeof value.seo === "number" &&
    typeof value.accessibility === "number"
    ? (value as PageSpeedResult)
    : null;
}

const PRIORITY_LABELS = { high: "vysoká", medium: "střední", low: "nízká" } as const;

/** Výstup AI uložený u auditu (starší nebo poškozený záznam = null). */
function readAiOutput(json: unknown): ProspectOutput | null {
  const parsed = ProspectOutputSchema.safeParse(json);
  return parsed.success ? parsed.data : null;
}

function formatCzk(value: number): string {
  return `${value.toLocaleString("cs-CZ")} Kč`;
}

function AiPanels({ ai, businessEmail }: { ai: ProspectOutput; businessEmail: string | null }) {
  const messageText = `${ai.message.subject}\n\n${ai.message.body}`;
  const email =
    businessEmail && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(businessEmail) ? businessEmail : null;
  const mailto = email
    ? `mailto:${encodeURIComponent(email)}?subject=${encodeURIComponent(ai.message.subject)}&body=${encodeURIComponent(ai.message.body)}`
    : null;
  const price =
    ai.offer.price_min_czk !== null && ai.offer.price_max_czk !== null
      ? ai.offer.price_min_czk === ai.offer.price_max_czk
        ? formatCzk(ai.offer.price_min_czk)
        : `${formatCzk(ai.offer.price_min_czk)} – ${formatCzk(ai.offer.price_max_czk)}`
      : null;
  return (
    <>
      <Panel
        title="Zpráva k oslovení"
        description="Zprávu odesíláte sami – aplikace nic neposílá."
        action={<CopyButton text={messageText} />}
      >
        <div className="flex flex-col gap-3">
          <p className="text-sm font-semibold">{ai.message.subject}</p>
          <p className="max-w-[65ch] text-[15px] leading-relaxed whitespace-pre-wrap">
            {ai.message.body}
          </p>
          {mailto ? (
            <a
              href={mailto}
              className="text-signal w-fit text-sm underline-offset-4 hover:underline"
            >
              Otevřít v e-mailu
            </a>
          ) : null}
        </div>
      </Panel>

      {ai.findings.length > 0 ? (
        <Panel title="Co AI zjistila" description="Každé zjištění vychází z kontroly auditu.">
          <ul className="flex flex-col gap-2">
            {ai.findings.map((finding) => (
              <li key={finding.check_id} className="text-sm">
                {finding.text}
                <span className="text-muted-foreground text-xs">
                  {" "}
                  (
                  {finding.check_id in CHECK_LABELS
                    ? CHECK_LABELS[finding.check_id as keyof typeof CHECK_LABELS]
                    : finding.check_id}
                  )
                </span>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      {ai.improvements.length > 0 ? (
        <Panel title="Co zlepšit a jak">
          <ul className="divide-border -my-2 divide-y">
            {ai.improvements.map((item, index) => (
              <li key={index} className="flex flex-col gap-1 py-2.5">
                <div className="flex flex-wrap items-baseline justify-between gap-x-4">
                  <span className="text-sm font-medium">{item.what}</span>
                  <span className="text-muted-foreground text-xs">
                    priorita {PRIORITY_LABELS[item.priority]}, asi {item.hours} h
                  </span>
                </div>
                <p className="text-muted-foreground text-sm">{item.how}</p>
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <Panel title="Nabídka">
        <dl className="divide-border -my-2 divide-y">
          <Fact label="Balíčky">
            {ai.offer.package_ids.length > 0 ? ai.offer.package_ids.join(", ") : "bez balíčku"}
          </Fact>
          <Fact label="Cena">{price ?? "neuvedena"}</Fact>
        </dl>
        {ai.offer.note ? (
          <p className="text-muted-foreground mt-3 text-sm">{ai.offer.note}</p>
        ) : null}
      </Panel>

      <Panel title="Scénář telefonátu">
        <ol className="flex list-decimal flex-col gap-1.5 pl-5 text-sm">
          {ai.call_script.map((line, index) => (
            <li key={index}>{line}</li>
          ))}
        </ol>
      </Panel>
    </>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between gap-4 py-2">
      <dt className="text-muted-foreground text-sm">{label}</dt>
      <dd className="min-w-0 text-right text-sm break-words">{children}</dd>
    </div>
  );
}

function CheckRow({ check }: { check: AuditCheck }) {
  const { Icon, className } = STATUS_ICON[check.status];
  return (
    <li className="flex items-start gap-3 py-2.5">
      <Icon className={cn("mt-0.5 size-4 shrink-0", className)} aria-hidden="true" />
      <div className="flex min-w-0 flex-1 flex-wrap items-baseline justify-between gap-x-4">
        <span className="text-sm">{CHECK_LABELS[check.id]}</span>
        <span className="text-muted-foreground text-xs">
          {CHECK_STATUS_LABELS[check.status]}
          {check.value ? `: ${check.value}` : ""}
        </span>
      </div>
    </li>
  );
}

function PageSpeedGauge({ label, score }: { label: string; score: number }) {
  return (
    <div className="flex flex-col items-center gap-1">
      <span
        className={cn("text-3xl leading-none font-bold tabular-nums", SCORE_TEXT[scoreBand(score)])}
      >
        {score}
      </span>
      <span className="text-muted-foreground text-xs">{label}</span>
    </div>
  );
}

async function ProspectDetail({ params }: { params: Params }) {
  const { db } = await requireOwner();
  const { id } = await params;
  const businessId = Number(id);
  if (!Number.isSafeInteger(businessId) || businessId < 1) notFound();

  const detail = await getProspect(db, businessId);
  if (!detail) notFound();
  const { business, audit } = detail;
  const website = safeExternalUrl(business.website);
  const socials = (business.socials ?? {}) as Partial<Record<string, string>>;
  const checks = readChecks(audit?.checks).sort(
    (a, b) => STATUS_ORDER[a.status] - STATUS_ORDER[b.status],
  );
  const problems = checks.filter((check) => check.status === "fail" || check.status === "warn");
  const fine = checks.filter((check) => check.status === "pass" || check.status === "na");
  const pagespeed = readPageSpeed(audit?.pagespeed);
  const ai = readAiOutput(audit?.ai_output);

  return (
    <div className="flex flex-col gap-6">
      <Link
        href="/prospects"
        className="text-muted-foreground hover:text-foreground inline-flex w-fit items-center gap-1 text-sm"
      >
        <ChevronLeft className="size-4" aria-hidden="true" />
        Klienti
      </Link>

      <header className="flex flex-wrap items-start justify-between gap-4">
        <div className="flex max-w-3xl min-w-0 flex-col gap-2">
          <h1 className="text-[26px] leading-tight font-bold tracking-tight text-balance">
            {business.name}
          </h1>
          <div className="text-muted-foreground flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
            <span>
              {CATEGORY_LABELS[business.category as keyof typeof CATEGORY_LABELS] ??
                business.category}
            </span>
            <span>{business.address ?? business.municipality ?? business.district ?? "–"}</span>
            {business.opportunity_score !== null ? (
              <span>
                příležitost{" "}
                <strong
                  className={cn("tabular-nums", SCORE_TEXT[scoreBand(business.opportunity_score)])}
                >
                  {business.opportunity_score}
                </strong>
              </span>
            ) : null}
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <ProspectStatusSelect id={business.id} status={business.status} />
          <RequeueButton id={business.id} />
          {website ? (
            <a
              href={website}
              target="_blank"
              rel="noopener noreferrer nofollow"
              className="bg-signal text-signal-foreground hover:bg-signal/90 focus-visible:ring-signal/40 inline-flex h-9 items-center gap-2 rounded-lg px-3.5 text-sm font-medium outline-none focus-visible:ring-3"
            >
              Otevřít web
              <ExternalLink className="size-4" aria-hidden="true" />
            </a>
          ) : null}
        </div>
      </header>

      <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <div className="flex flex-col gap-6">
          {ai ? <AiPanels ai={ai} businessEmail={business.email} /> : null}
          <Panel
            title="Audit webu"
            description={
              audit
                ? `Prověřeno ${formatDateTime(audit.created_at)}`
                : "Podnik ještě nebyl prověřen – audit proběhne v některém z dalších běhů."
            }
          >
            {!audit ? (
              <p className="text-muted-foreground text-sm">Zatím bez výsledků.</p>
            ) : audit.kind === "no_website" ? (
              <p className="max-w-[65ch] text-[15px] leading-relaxed">
                Podnik podle OpenStreetMap nemá vlastní web. To je sama o sobě příležitost: ověřte,
                jestli opravdu žádný nemá, a nabídněte jednoduchou prezentaci.
              </p>
            ) : (
              <div className="flex flex-col gap-4">
                {problems.length > 0 ? (
                  <section aria-labelledby="problems-heading">
                    <h3 id="problems-heading" className="text-sm font-semibold">
                      Co zlepšit ({problems.length})
                    </h3>
                    <ul className="divide-border divide-y">
                      {problems.map((check) => (
                        <CheckRow key={check.id} check={check} />
                      ))}
                    </ul>
                  </section>
                ) : (
                  <p className="text-sm">Audit nenašel žádný nedostatek.</p>
                )}
                {fine.length > 0 ? (
                  <details className="group">
                    <summary className="text-muted-foreground hover:text-foreground cursor-pointer text-sm">
                      V pořádku nebo nelze posoudit ({fine.length})
                    </summary>
                    <ul className="divide-border divide-y">
                      {fine.map((check) => (
                        <CheckRow key={check.id} check={check} />
                      ))}
                    </ul>
                  </details>
                ) : null}
              </div>
            )}
          </Panel>

          {pagespeed ? (
            <Panel title="PageSpeed na mobilu" description="Skóre Google Lighthouse 0–100">
              <div className="grid grid-cols-3 gap-4">
                <PageSpeedGauge label="Rychlost" score={pagespeed.performance} />
                <PageSpeedGauge label="SEO" score={pagespeed.seo} />
                <PageSpeedGauge label="Přístupnost" score={pagespeed.accessibility} />
              </div>
            </Panel>
          ) : null}
        </div>

        <div className="flex flex-col gap-6">
          <Panel title="Kontakty">
            <dl className="divide-border -my-2 divide-y">
              <Fact label="Web">
                {website ? (
                  <a
                    href={website}
                    target="_blank"
                    rel="noopener noreferrer nofollow"
                    className="text-signal underline-offset-4 hover:underline"
                  >
                    {new URL(website).hostname.replace(/^www\./, "")}
                  </a>
                ) : (
                  "nemá"
                )}
              </Fact>
              <Fact label="Telefon">
                {business.phone ? (
                  <a href={`tel:${business.phone.replace(/[^\d+]/g, "")}`}>{business.phone}</a>
                ) : (
                  "–"
                )}
              </Fact>
              <Fact label="E-mail">{business.email ?? "–"}</Fact>
              {SOCIAL_NETWORKS.filter((network) => socials[network]).map((network) => {
                const url = safeExternalUrl(socials[network]);
                return url ? (
                  <Fact key={network} label={network}>
                    <a
                      href={url}
                      target="_blank"
                      rel="noopener noreferrer nofollow"
                      className="text-signal underline-offset-4 hover:underline"
                    >
                      profil
                    </a>
                  </Fact>
                ) : null;
              })}
              <Fact label="Obvod">{business.district ?? "–"}</Fact>
            </dl>
          </Panel>

          <Panel title="Poznámka">
            <ProspectNotes id={business.id} notes={business.notes} />
          </Panel>
        </div>
      </div>

      <p className="text-muted-foreground text-xs">
        Údaje o podniku © přispěvatelé OpenStreetMap (ODbL).
      </p>
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Načítám detail">
      <Skeleton className="h-4 w-24" />
      <Skeleton className="h-9 w-2/3" />
      <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
        <Skeleton className="h-96 w-full rounded-xl" />
        <Skeleton className="h-96 w-full rounded-xl" />
      </div>
    </div>
  );
}

export default function ProspectDetailPage(props: PageProps<"/prospects/[id]">) {
  return (
    <Suspense fallback={<DetailSkeleton />}>
      <ProspectDetail params={props.params} />
    </Suspense>
  );
}
