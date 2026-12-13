import type { LatestAnalysis } from "@gig-radar/core/db";
import { formatDateTime } from "@gig-radar/core/format";
import {
  AlertTriangle,
  CircleHelp,
  ListChecks,
  MessageSquareText,
  PackageCheck,
  ThumbsUp,
  type LucideIcon,
} from "lucide-react";
import { CopyButton, RequeueButton } from "@/components/job-controls";
import { ScoreTrack } from "@/components/score";
import { cn } from "cn";

// AI hodnocení v detailu poptávky: horní souhrn (skóre, verdikt, čísla, odůvodnění)
// a pod ním rozbor po tématech. Rozbor (silné stránky, postup, otázky) mají poptávky
// vyhodnocené promptem triage@1.2+; u starších nabídne „Vyhodnotit znovu“.

const VERDICT_LABELS: Record<string, string> = {
  strong: "Silný kandidát",
  maybe: "Možná",
  reject: "Nevhodné",
};

const ATTRACTIVENESS_LABELS: Record<string, string> = {
  high: "Výborná sazba",
  ok: "Sazba v pořádku",
  low: "Nízká sazba",
  unknown: "Rozpočet neuveden",
};

const CATEGORY_LABELS: Record<string, string> = {
  copywriting: "Copywriting",
  translation: "Překlad",
  seo: "SEO",
  web: "Web",
  app: "Aplikace",
  scripting: "Skripty",
  graphics: "Grafika",
  photo: "Foto",
  video: "Video",
  audio: "Audio",
  data: "Data",
  automation: "Automatizace",
  bi: "BI a reporty",
  research: "Výzkum",
  presentation: "Prezentace",
  other: "Ostatní",
};

const RISK_LABELS: Record<string, string> = {
  onsite: "Práce na místě",
  phone: "Telefonování",
  physical_work: "Fyzická práce",
  licensed_expertise: "Licencovaná odbornost",
  client_system_access: "Přístup do systémů klienta",
  full_time: "Plný úvazek",
  unpaid_test: "Neplacený test",
  unrealistic_scope: "Nereálný rozsah",
  low_budget: "Nízký rozpočet",
  scam_suspected: "Podezření na podvod",
  prompt_injection: "Pokus o manipulaci AI",
  academic_cheating: "Akademický podvod",
  adult: "Obsah pro dospělé",
  other: "Jiné riziko",
};

interface RiskSignal {
  code: string;
  note: string;
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}

function asStrings(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((item): item is string => typeof item === "string" && item.trim() !== "")
    : [];
}

function asRisks(value: unknown): RiskSignal[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item) => {
    const record = asRecord(item);
    return typeof record.code === "string"
      ? [{ code: record.code, note: typeof record.note === "string" ? record.note : "" }]
      : [];
  });
}

const formatCzk = (value: number) =>
  new Intl.NumberFormat("cs-CZ", { maximumFractionDigits: 0 }).format(value);

function Chip({
  tone,
  children,
}: {
  tone: "good" | "warn" | "bad" | "neutral";
  children: React.ReactNode;
}) {
  return (
    <span
      className={cn(
        "inline-flex h-6 items-center rounded-full px-2.5 text-xs font-medium",
        tone === "good" && "bg-score-strong/12 text-score-strong",
        tone === "warn" && "bg-score-mid/12 text-score-mid",
        tone === "bad" && "bg-score-bad/12 text-score-bad",
        tone === "neutral" && "bg-muted text-muted-foreground",
      )}
    >
      {children}
    </span>
  );
}

function TopicCard({
  icon: Icon,
  title,
  tone = "neutral",
  action,
  children,
}: {
  icon: LucideIcon;
  title: string;
  tone?: "good" | "bad" | "neutral";
  action?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <section className="bg-card border-border flex flex-col gap-3 rounded-xl border p-5">
      <header className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className={cn(
            "flex size-7 items-center justify-center rounded-lg",
            tone === "good" && "bg-score-strong/12 text-score-strong",
            tone === "bad" && "bg-score-bad/12 text-score-bad",
            tone === "neutral" && "bg-signal/12 text-signal",
          )}
        >
          <Icon className="size-4" />
        </span>
        <h3 className="text-sm font-semibold">{title}</h3>
        {action ? <div className="ml-auto">{action}</div> : null}
      </header>
      {children}
    </section>
  );
}

function BulletList({ items }: { items: string[] }) {
  return (
    <ul className="flex flex-col gap-1.5 text-sm leading-relaxed">
      {items.map((item) => (
        <li key={item} className="flex gap-2">
          <span
            aria-hidden="true"
            className="bg-muted-foreground/50 mt-2 size-1 shrink-0 rounded-full"
          />
          <span>{item}</span>
        </li>
      ))}
    </ul>
  );
}

export function AiAssessment({
  jobId,
  analysis,
  prefilterReason,
  analysisStatus,
  finalScore,
  triageScore,
}: {
  jobId: number;
  analysis: LatestAnalysis | null;
  prefilterReason: string | null;
  analysisStatus: string;
  finalScore: number | null;
  triageScore: number | null;
}) {
  // Pre-filtrovaná poptávka (např. zamčený popis) nemá platné hodnocení, i když starší existuje
  if (!analysis || analysisStatus === "prefiltered") {
    const description =
      analysisStatus === "prefiltered"
        ? `Vyřazeno pre-filtrem: ${prefilterReason ?? "bez důvodu"}.`
        : analysisStatus === "failed"
          ? "AI analýza se ani po 3 pokusech nepovedla."
          : "Čeká na AI triáž. Proběhne při nejbližším běhu radaru.";
    return (
      <section className="bg-card border-border flex flex-wrap items-center justify-between gap-3 rounded-xl border p-5">
        <div className="flex flex-col gap-1">
          <h2 className="text-sm font-semibold">AI hodnocení</h2>
          <p className="text-muted-foreground text-sm">{description}</p>
        </div>
        {analysisStatus !== "pending" ? <RequeueButton jobId={jobId} /> : null}
      </section>
    );
  }

  const output = asRecord(analysis.output);
  const summary = typeof output.summary === "string" ? output.summary : null;
  const risks = asRisks(output.risk_signals);
  const missing = asStrings(analysis.missing_info);
  const deliverables = asStrings(output.deliverables);
  const strengths = asStrings(output.strengths);
  const concerns = asStrings(output.concerns);
  const approach = asStrings(output.approach);
  const questions = asStrings(output.client_questions);
  const techStack = asStrings(output.tech_stack);
  const deadline = typeof output.deadline === "string" ? output.deadline : null;
  const attractiveness = analysis.attractiveness ?? "unknown";
  const verdict = analysis.verdict;
  const hasDetail = strengths.length + concerns.length + approach.length + questions.length > 0;

  const metrics = [
    {
      label: "Odhad práce",
      value:
        analysis.estimated_hours_likely !== null ? `${analysis.estimated_hours_likely} h` : "–",
      hint:
        analysis.estimated_hours_min !== null && analysis.estimated_hours_max !== null
          ? `rozpětí ${analysis.estimated_hours_min}–${analysis.estimated_hours_max} h`
          : null,
    },
    {
      label: "Efektivní sazba",
      value:
        analysis.effective_hourly_rate_czk !== null
          ? `${formatCzk(analysis.effective_hourly_rate_czk)} Kč/h`
          : "–",
      hint: ATTRACTIVENESS_LABELS[attractiveness] ?? null,
    },
    {
      label: "Jistota AI",
      value: analysis.confidence !== null ? `${Math.round(analysis.confidence * 100)} %` : "–",
      hint: analysis.confidence !== null && analysis.confidence < 0.6 ? "zadání je nejasné" : null,
    },
    {
      label: "Termín",
      value: deadline ?? "neuveden",
      hint: analysis.category ? (CATEGORY_LABELS[analysis.category] ?? analysis.category) : null,
    },
  ];

  return (
    <div className="flex flex-col gap-4">
      <section className="bg-card border-border overflow-hidden rounded-xl border">
        <header className="border-border flex flex-wrap items-center justify-between gap-3 border-b px-5 py-3">
          <h2 className="text-sm font-semibold">AI hodnocení</h2>
          <RequeueButton jobId={jobId} />
        </header>
        <div className="grid gap-6 p-5 lg:grid-cols-[17rem_minmax(0,1fr)]">
          <div className="flex flex-col gap-4">
            <ScoreTrack finalScore={finalScore} triageScore={triageScore} />
            <div className="flex flex-wrap gap-1.5">
              {verdict ? (
                <Chip tone={verdict === "strong" ? "good" : verdict === "reject" ? "bad" : "warn"}>
                  {VERDICT_LABELS[verdict] ?? verdict}
                </Chip>
              ) : null}
              <Chip
                tone={
                  attractiveness === "high"
                    ? "good"
                    : attractiveness === "low"
                      ? "bad"
                      : attractiveness === "ok"
                        ? "warn"
                        : "neutral"
                }
              >
                {ATTRACTIVENESS_LABELS[attractiveness] ?? attractiveness}
              </Chip>
            </div>
          </div>
          <div className="flex min-w-0 flex-col gap-5">
            {summary ? (
              <p className="text-[17px] leading-relaxed font-medium text-balance">{summary}</p>
            ) : null}
            <dl className="bg-border grid grid-cols-2 gap-px overflow-hidden rounded-lg border sm:grid-cols-4">
              {metrics.map((item) => (
                <div key={item.label} className="bg-card flex flex-col gap-0.5 p-3">
                  <dt className="text-muted-foreground text-xs">{item.label}</dt>
                  <dd className="truncate font-semibold tabular-nums" title={item.value}>
                    {item.value}
                  </dd>
                  {item.hint ? (
                    <dd className="text-muted-foreground truncate text-xs">{item.hint}</dd>
                  ) : null}
                </div>
              ))}
            </dl>
            {analysis.reasoning ? (
              <div className="flex flex-col gap-1.5">
                <h3 className="text-muted-foreground text-xs font-medium">Proč toto skóre</h3>
                <p className="max-w-[75ch] text-sm leading-relaxed">{analysis.reasoning}</p>
              </div>
            ) : null}
            {techStack.length > 0 ? (
              <div className="flex flex-wrap gap-1.5">
                {techStack.map((tech) => (
                  <span
                    key={tech}
                    className="bg-muted text-foreground/80 rounded-md px-2 py-0.5 text-xs"
                  >
                    {tech}
                  </span>
                ))}
              </div>
            ) : null}
          </div>
        </div>
        <p className="text-muted-foreground border-border border-t px-5 py-2.5 text-xs">
          {analysis.stage === "triage" ? "Rychlá triáž" : "Plná analýza"} z{" "}
          {formatDateTime(analysis.created_at)}, model {analysis.model ?? "neuveden"}, prompt{" "}
          {analysis.prompt_version ?? "neuveden"}
        </p>
      </section>

      <div className="grid gap-4 md:grid-cols-2">
        {strengths.length > 0 ? (
          <TopicCard icon={ThumbsUp} title="Proč se hodí" tone="good">
            <BulletList items={strengths} />
          </TopicCard>
        ) : null}
        {concerns.length > 0 || risks.length > 0 ? (
          <TopicCard icon={AlertTriangle} title="Slabá místa a rizika" tone="bad">
            {concerns.length > 0 ? <BulletList items={concerns} /> : null}
            {risks.length > 0 ? (
              <ul className="flex flex-col gap-2">
                {risks.map((risk, index) => (
                  <li
                    key={`${risk.code}-${index}`}
                    className="border-score-bad/60 border-l-2 pl-3 text-sm"
                  >
                    <span className="text-score-bad text-xs font-medium">
                      {RISK_LABELS[risk.code] ?? risk.code}
                    </span>
                    {risk.note ? <p className="leading-snug">{risk.note}</p> : null}
                  </li>
                ))}
              </ul>
            ) : null}
          </TopicCard>
        ) : null}
        {deliverables.length > 0 ? (
          <TopicCard icon={PackageCheck} title="Co se má odevzdat">
            <BulletList items={deliverables} />
          </TopicCard>
        ) : null}
        {approach.length > 0 ? (
          <TopicCard icon={ListChecks} title="Postup dodání">
            <ol className="flex flex-col gap-2 text-sm leading-relaxed">
              {approach.map((step, index) => (
                <li key={step} className="flex gap-2.5">
                  <span className="bg-signal/12 text-signal flex size-5 shrink-0 items-center justify-center rounded-full text-[11px] font-semibold tabular-nums">
                    {index + 1}
                  </span>
                  <span>{step}</span>
                </li>
              ))}
            </ol>
          </TopicCard>
        ) : null}
        {missing.length > 0 ? (
          <TopicCard icon={CircleHelp} title="V zadání chybí">
            <BulletList items={missing} />
          </TopicCard>
        ) : null}
        {questions.length > 0 ? (
          <TopicCard
            icon={MessageSquareText}
            title="Otázky pro klienta"
            action={
              <CopyButton
                text={questions.map((q) => `- ${q}`).join("\n")}
                label="Kopírovat otázky"
              />
            }
          >
            <BulletList items={questions} />
          </TopicCard>
        ) : null}
        {!hasDetail ? (
          <section className="border-border text-muted-foreground flex flex-col gap-2 rounded-xl border border-dashed p-5 text-sm md:col-span-2">
            <p>
              Toto hodnocení vzniklo starší verzí AI. Podrobný rozbor (proč se hodí, slabá místa,
              postup dodání a otázky pro klienta) doplní nové vyhodnocení.
            </p>
            <div>
              <RequeueButton jobId={jobId} />
            </div>
          </section>
        ) : null}
      </div>
    </div>
  );
}
