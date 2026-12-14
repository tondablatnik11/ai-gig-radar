"use client";

import { BUSINESS_STATUSES } from "@gig-radar/core/schemas";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { toast } from "sonner";
import { setProspectStatus, toggleRegion } from "@/app/(app)/prospects/prospect-actions";
import { PROSPECT_STATUS_LABELS } from "@/components/prospect-labels";
import { cn } from "cn";

// Klientské ovládací prvky záložky Klienti: zapnutí kraje a stav podniku.

export function RegionToggle({
  code,
  name,
  enabled,
}: {
  code: string;
  name: string;
  enabled: boolean;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <button
      type="button"
      role="switch"
      aria-checked={enabled}
      aria-label={`${enabled ? "Vypnout" : "Zapnout"} ${name}`}
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await toggleRegion(code, !enabled);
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

export function ProspectStatusSelect({ id, status }: { id: number; status: string }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <label className="inline-flex items-center gap-2 text-sm">
      <span className="text-muted-foreground">Stav</span>
      <select
        value={status}
        disabled={pending}
        aria-label="Změnit stav podniku"
        onChange={(event) => {
          const next = event.target.value;
          startTransition(async () => {
            const result = await setProspectStatus(id, next);
            if (result.ok) {
              toast.success(
                `Stav: ${PROSPECT_STATUS_LABELS[next as keyof typeof PROSPECT_STATUS_LABELS] ?? next}`,
              );
              router.refresh();
            } else {
              toast.error(result.message ?? "Stav se nepodařilo změnit.");
            }
          });
        }}
        className="border-input bg-card focus-visible:border-ring focus-visible:ring-ring/30 h-9 rounded-lg border px-2.5 text-sm outline-none focus-visible:ring-3 disabled:opacity-60"
      >
        {BUSINESS_STATUSES.map((value) => (
          <option key={value} value={value}>
            {PROSPECT_STATUS_LABELS[value]}
          </option>
        ))}
      </select>
    </label>
  );
}
