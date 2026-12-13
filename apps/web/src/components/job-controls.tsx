"use client";

import { JOB_STATUSES, JOB_STATUS_LABELS } from "@gig-radar/core/schemas";
import { Check, Copy, RotateCcw } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { requeueAnalysis, toggleSource, updateJobStatus } from "@/app/(app)/job-actions";
import { cn } from "cn";

// Klientské ovládací prvky nad server akcemi: stav poptávky, nové vyhodnocení, zapnutí zdroje.

export function JobStatusSelect({
  jobId,
  status,
  compact = false,
}: {
  jobId: number;
  status: string;
  compact?: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <label className={cn("inline-flex items-center gap-2 text-sm", compact && "text-xs")}>
      <span className={compact ? "sr-only" : "text-muted-foreground"}>Stav</span>
      <select
        value={status}
        disabled={pending}
        aria-label="Změnit stav poptávky"
        onChange={(event) => {
          const next = event.target.value;
          startTransition(async () => {
            const result = await updateJobStatus(jobId, next);
            if (result.ok) {
              toast.success(
                `Přesunuto: ${JOB_STATUS_LABELS[next as keyof typeof JOB_STATUS_LABELS] ?? next}`,
              );
              router.refresh();
            } else {
              toast.error(result.message ?? "Stav se nepodařilo změnit.");
            }
          });
        }}
        className={cn(
          "border-input bg-card focus-visible:border-ring focus-visible:ring-ring/30 rounded-lg border outline-none focus-visible:ring-3 disabled:opacity-60",
          compact ? "h-7 px-1.5 text-xs" : "h-9 px-2.5 text-sm",
        )}
      >
        {JOB_STATUSES.map((value) => (
          <option key={value} value={value}>
            {JOB_STATUS_LABELS[value]}
          </option>
        ))}
      </select>
    </label>
  );
}

export function RequeueButton({ jobId }: { jobId: number }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await requeueAnalysis(jobId);
          if (result.ok) {
            toast.success(result.message ?? "Zařazeno k novému vyhodnocení.");
            router.refresh();
          } else {
            toast.error(result.message ?? "Akce selhala.");
          }
        })
      }
      className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/40 inline-flex items-center gap-1.5 rounded-md text-xs outline-none focus-visible:ring-3 disabled:opacity-60"
    >
      <RotateCcw className={cn("size-3.5", pending && "animate-spin")} aria-hidden="true" />
      Vyhodnotit znovu
    </button>
  );
}

export function SourceToggle({
  sourceId,
  enabled,
  name,
}: {
  sourceId: number;
  enabled: boolean;
  name: string;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label={`${enabled ? "Vypnout" : "Zapnout"} zdroj ${name}`}
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await toggleSource(sourceId, !enabled);
          if (result.ok) {
            toast.success(`${name}: ${enabled ? "vypnuto" : "zapnuto"}`);
            router.refresh();
          } else {
            toast.error(result.message ?? "Akce selhala.");
          }
        })
      }
      className={cn(
        "focus-visible:ring-ring/40 relative inline-flex h-5 w-9 shrink-0 items-center rounded-full outline-none transition-colors focus-visible:ring-3 disabled:opacity-60",
        enabled ? "bg-signal" : "bg-muted-foreground/30",
      )}
    >
      <span
        aria-hidden="true"
        className={cn(
          "bg-card size-4 rounded-full shadow-sm transition-transform",
          enabled ? "translate-x-[18px]" : "translate-x-0.5",
        )}
      />
    </button>
  );
}

export function CopyButton({ text, label = "Kopírovat" }: { text: string; label?: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
          setCopied(true);
          setTimeout(() => setCopied(false), 1800);
        } catch {
          toast.error("Schránka není dostupná.");
        }
      }}
      className="text-muted-foreground hover:text-foreground focus-visible:ring-ring/40 inline-flex items-center gap-1.5 rounded-md text-xs outline-none focus-visible:ring-3"
    >
      {copied ? (
        <Check className="text-score-strong size-3.5" aria-hidden="true" />
      ) : (
        <Copy className="size-3.5" aria-hidden="true" />
      )}
      {copied ? "Zkopírováno" : label}
    </button>
  );
}
