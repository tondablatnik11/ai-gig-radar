import type { LatestAnalysis } from "@gig-radar/core/db";
import { formatDateTime } from "@gig-radar/core/format";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

// Karta „AI hodnocení“ v detailu poptávky – výsledek sloučené triáže (fáze 2).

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
        ? `Vyřazeno pre-filtrem: ${prefilterReason ?? "bez důvodu"}`
        : analysisStatus === "failed"
          ? "AI analýza se po 3 pokusech nepovedla."
          : "Čeká na AI analýzu (pnpm pipeline:run nebo hodinový běh).";
    return (
      <Card>
        <CardHeader>
          <CardTitle>AI hodnocení</CardTitle>
          <CardDescription>{description}</CardDescription>
        </CardHeader>
      </Card>
    );
  }

  const output = asRecord(analysis.output);
  const summary = typeof output.summary === "string" ? output.summary : null;
  const risks = asRisks(output.risk_signals);
  const missing = asStrings(analysis.missing_info);
  const deliverables = asStrings(output.deliverables);
  const attractiveness = analysis.attractiveness ?? "unknown";

  return (
    <Card>
      <CardHeader>
        <CardTitle>AI hodnocení</CardTitle>
        <CardDescription>
          {analysis.stage === "triage" ? "Rychlá triáž" : "Plná analýza"} ·{" "}
          {formatDateTime(analysis.created_at)}
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-4 text-sm">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-2xl font-semibold tabular-nums">
            {analysis.feasibility_score ?? "–"}
            <span className="text-muted-foreground text-sm font-normal"> / 100</span>
          </span>
          {analysis.verdict ? (
            <Badge variant={analysis.verdict === "reject" ? "destructive" : "secondary"}>
              {VERDICT_LABELS[analysis.verdict] ?? analysis.verdict}
            </Badge>
          ) : null}
          <Badge variant={attractiveness === "low" ? "destructive" : "outline"}>
            {ATTRACTIVENESS_LABELS[attractiveness] ?? attractiveness}
          </Badge>
        </div>

        {summary ? <p>{summary}</p> : null}

        <dl className="grid grid-cols-2 gap-3">
          <div>
            <dt className="text-muted-foreground text-xs">Odhad hodin</dt>
            <dd className="tabular-nums">
              {analysis.estimated_hours_likely ?? "–"} h
              {analysis.estimated_hours_min !== null && analysis.estimated_hours_max !== null ? (
                <span className="text-muted-foreground">
                  {" "}
                  ({analysis.estimated_hours_min}–{analysis.estimated_hours_max})
                </span>
              ) : null}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">Efektivní sazba</dt>
            <dd className="tabular-nums">
              {analysis.effective_hourly_rate_czk !== null
                ? `${formatCzk(analysis.effective_hourly_rate_czk)} Kč/h`
                : "–"}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">Jistota</dt>
            <dd className="tabular-nums">
              {analysis.confidence !== null ? `${Math.round(analysis.confidence * 100)} %` : "–"}
            </dd>
          </div>
          <div>
            <dt className="text-muted-foreground text-xs">Kategorie</dt>
            <dd>{analysis.category ?? "–"}</dd>
          </div>
        </dl>

        {analysis.reasoning ? (
          <div>
            <div className="text-muted-foreground text-xs">Zdůvodnění</div>
            <p>{analysis.reasoning}</p>
          </div>
        ) : null}

        {deliverables.length > 0 ? (
          <div>
            <div className="text-muted-foreground text-xs">Výstupy</div>
            <ul className="list-disc pl-5">
              {deliverables.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ) : null}

        {risks.length > 0 ? (
          <div>
            <div className="text-muted-foreground text-xs">Rizika</div>
            <ul className="flex flex-col gap-1">
              {risks.map((risk, index) => (
                <li key={`${risk.code}-${index}`}>
                  <Badge variant="outline" className="mr-1">
                    {risk.code}
                  </Badge>
                  {risk.note}
                </li>
              ))}
            </ul>
          </div>
        ) : null}

        {missing.length > 0 ? (
          <div>
            <div className="text-muted-foreground text-xs">Chybí v zadání</div>
            <ul className="list-disc pl-5">
              {missing.map((item) => (
                <li key={item}>{item}</li>
              ))}
            </ul>
          </div>
        ) : null}

        <p className="text-muted-foreground text-xs">
          Model {analysis.model ?? "–"} ({analysis.route ?? "–"}) · prompt{" "}
          {analysis.prompt_version ?? "–"}
        </p>
      </CardContent>
    </Card>
  );
}
