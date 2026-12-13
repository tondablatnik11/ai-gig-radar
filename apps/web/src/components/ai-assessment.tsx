import type { LatestAnalysis } from "@gig-radar/core/db";
import { formatDateTime } from "@gig-radar/core/format";
import { cn } from "cn";

// Obsah panelu „Hodnocení“ v detailu poptávky – výsledek sloučené triáže (fáze 2).
// Velké skóre kreslí ScoreTrack nad tímto blokem; tady jsou verdikt, čísla a důvody.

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
    ? value.filter((item): item is string => typeof item === "string")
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

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="flex flex-col gap-1.5">
      <h3 className="text-muted-foreground text-xs font-medium">{title}</h3>
      {children}
    </div>
  );
}

export function AiAssessment({
  analysis,
  prefilterReason,
  analysisStatus,
}: {
  analysis: LatestAnalysis | null;
  prefilterReason: string | null;
  analysisStatus: string;
}) {
  if (!analysis) {
    const description =
      analysisStatus === "prefiltered"
        ? `Vyřazeno pre-filtrem: ${prefilterReason ?? "bez důvodu"}.`
        : analysisStatus === "failed"
          ? "AI analýza se ani po 3 pokusech nepovedla."
          : "Čeká na AI triáž. Proběhne při nejbližším běhu radaru.";
    return <p className="text-muted-foreground text-sm">{description}</p>;
  }

  const output = asRecord(analysis.output);
  const summary = typeof output.summary === "string" ? output.summary : null;
  const risks = asRisks(output.risk_signals);
  const missing = asStrings(analysis.missing_info);
  const deliverables = asStrings(output.deliverables);
  const attractiveness = analysis.attractiveness ?? "unknown";
  const verdict = analysis.verdict;

  return (
    <div className="flex flex-col gap-5 text-sm">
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

      {summary ? <p className="leading-relaxed">{summary}</p> : null}

      <dl className="bg-muted/60 grid grid-cols-2 gap-px overflow-hidden rounded-lg">
        {[
          {
            label: "Odhad práce",
            value:
              analysis.estimated_hours_likely !== null
                ? `${analysis.estimated_hours_likely} h`
                : "–",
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
            hint: null,
          },
          {
            label: "Jistota AI",
            value:
              analysis.confidence !== null ? `${Math.round(analysis.confidence * 100)} %` : "–",
            hint: null,
          },
          { label: "Kategorie", value: analysis.category ?? "–", hint: null },
        ].map((item) => (
          <div key={item.label} className="bg-card flex flex-col gap-0.5 p-3">
            <dt className="text-muted-foreground text-xs">{item.label}</dt>
            <dd className="font-semibold tabular-nums">{item.value}</dd>
            {item.hint ? <dd className="text-muted-foreground text-xs">{item.hint}</dd> : null}
          </div>
        ))}
      </dl>

      {analysis.reasoning ? (
        <Block title="Proč">
          <p className="leading-relaxed">{analysis.reasoning}</p>
        </Block>
      ) : null}

      {deliverables.length > 0 ? (
        <Block title="Co se má odevzdat">
          <ul className="flex list-disc flex-col gap-1 pl-5">
            {deliverables.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </Block>
      ) : null}

      {risks.length > 0 ? (
        <Block title="Rizika">
          <ul className="flex flex-col gap-2">
            {risks.map((risk, index) => (
              <li key={`${risk.code}-${index}`} className="border-score-bad/60 border-l-2 pl-3">
                <span className="text-score-bad text-xs font-medium">{risk.code}</span>
                {risk.note ? <p className="leading-snug">{risk.note}</p> : null}
              </li>
            ))}
          </ul>
        </Block>
      ) : null}

      {missing.length > 0 ? (
        <Block title="V zadání chybí">
          <ul className="flex list-disc flex-col gap-1 pl-5">
            {missing.map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </Block>
      ) : null}

      <p className="text-muted-foreground border-border border-t pt-3 text-xs">
        {analysis.stage === "triage" ? "Rychlá triáž" : "Plná analýza"} z{" "}
        {formatDateTime(analysis.created_at)}, model {analysis.model ?? "neuveden"}, prompt{" "}
        {analysis.prompt_version ?? "neuveden"}
      </p>
    </div>
  );
}
