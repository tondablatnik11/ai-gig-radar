import { JOB_STATUS_LABELS, type JobStatus } from "@gig-radar/core/schemas";
import { cn } from "cn";

// Stav obchodního případu jako tichý štítek s barevnou tečkou – barvou nesoupeří se skóre.

const STATUS_DOT: Record<JobStatus, string> = {
  new: "bg-signal",
  contacted: "bg-score-mid",
  negotiating: "bg-score-mid",
  won: "bg-score-strong",
  lost: "bg-score-bad",
  archived: "bg-score-low",
};

export function JobStatusBadge({ status, className }: { status: string; className?: string }) {
  const known = status in JOB_STATUS_LABELS ? (status as JobStatus) : null;
  return (
    <span
      className={cn(
        "border-border bg-card text-foreground/80 inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-xs whitespace-nowrap",
        className,
      )}
    >
      <span
        aria-hidden="true"
        className={cn("size-1.5 rounded-full", known ? STATUS_DOT[known] : "bg-score-low")}
      />
      {known ? JOB_STATUS_LABELS[known] : status}
    </span>
  );
}
