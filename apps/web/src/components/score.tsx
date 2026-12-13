import { cn } from "cn";

// Skóre poptávky je hlavní signál celé aplikace: stejná barevná pásma v seznamu i detailu.
// Pásma: ≥ 85 silná (zobrazuje se, kandidát na upozornění), 60–84 zvážit, < 60 slabá.

export type ScoreBand = "strong" | "mid" | "low";

export function scoreBand(score: number): ScoreBand {
  if (score >= 85) return "strong";
  if (score >= 60) return "mid";
  return "low";
}

const BAND_TEXT: Record<ScoreBand, string> = {
  strong: "text-score-strong",
  mid: "text-score-mid",
  low: "text-score-low",
};

const BAND_BG: Record<ScoreBand, string> = {
  strong: "bg-score-strong",
  mid: "bg-score-mid",
  low: "bg-score-low",
};

const PENDING_LABELS: Record<string, string> = {
  pending: "čeká",
  prefiltered: "vyřazeno",
  failed: "chyba",
};

/** Skóre v řádku seznamu: číslo, pod ním odkud pochází; barevná linka vlevo nese pásmo. */
export function ScoreMark({
  finalScore,
  triageScore,
  analysisStatus,
}: {
  finalScore: number | null;
  triageScore: number | null;
  analysisStatus: string;
}) {
  const score = finalScore ?? triageScore;
  if (score === null) {
    return (
      <div className="flex w-14 flex-col items-center justify-center gap-0.5 self-stretch">
        <span className="text-muted-foreground/60 text-xl leading-none font-semibold">–</span>
        <span className="text-muted-foreground text-[11px]">
          {PENDING_LABELS[analysisStatus] ?? "bez skóre"}
        </span>
      </div>
    );
  }
  const band = scoreBand(score);
  return (
    <div className="relative flex w-14 flex-col items-center justify-center gap-0.5 self-stretch">
      <span
        aria-hidden="true"
        className={cn("absolute inset-y-1 left-0 w-[3px] rounded-full", BAND_BG[band])}
      />
      <span className={cn("text-2xl leading-none font-bold tabular-nums", BAND_TEXT[band])}>
        {score}
      </span>
      <span className="text-muted-foreground text-[11px]">
        {finalScore !== null ? "finální" : "triáž"}
      </span>
    </div>
  );
}

const THRESHOLDS = [
  { value: 75, label: "plná analýza" },
  { value: 85, label: "zobrazit" },
  { value: 95, label: "upozornit" },
] as const;

/** Velké skóre v detailu s osou 0–100 a prahy pipeline. */
export function ScoreTrack({
  finalScore,
  triageScore,
}: {
  finalScore: number | null;
  triageScore: number | null;
}) {
  const score = finalScore ?? triageScore;
  const band = score === null ? null : scoreBand(score);
  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-end gap-3">
        <span
          className={cn(
            "text-6xl leading-[0.85] font-bold tracking-tight tabular-nums",
            band ? BAND_TEXT[band] : "text-muted-foreground/50",
          )}
        >
          {score ?? "–"}
        </span>
        <span className="text-muted-foreground pb-0.5 text-sm">
          {score === null
            ? "zatím bez skóre"
            : finalScore !== null
              ? "finální skóre / 100"
              : "skóre triáže / 100"}
        </span>
      </div>
      <div className="relative pt-1 pb-5" aria-hidden="true">
        <div className="bg-muted h-1.5 w-full overflow-hidden rounded-full">
          {score !== null && band ? (
            <div
              className={cn("h-full rounded-full", BAND_BG[band])}
              style={{ width: `${score}%` }}
            />
          ) : null}
        </div>
        {THRESHOLDS.map((threshold) => (
          <div
            key={threshold.value}
            className="absolute top-0 flex -translate-x-1/2 flex-col items-center"
            style={{ left: `${threshold.value}%` }}
          >
            <span className="bg-foreground/40 h-3.5 w-px" />
            <span className="text-muted-foreground mt-0.5 text-[10px] whitespace-nowrap">
              {threshold.value}
            </span>
          </div>
        ))}
      </div>
      <p className="text-muted-foreground text-xs">
        Od 75 běží plná analýza, od 85 se poptávka zobrazuje mezi silnými, od 95 přijde upozornění.
      </p>
    </div>
  );
}
