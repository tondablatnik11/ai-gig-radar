"use client";

import { BUSINESS_STATUSES } from "@gig-radar/core/schemas";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import {
  requeueProspect,
  saveProspectNotes,
  setProspectStatus,
  toggleRegion,
} from "@/app/(app)/prospects/prospect-actions";
import { Button } from "@/components/ui/button";
import { PROSPECT_STATUS_LABELS } from "@/components/prospect-labels";
import { cn } from "cn";

// Klientské ovládací prvky záložky Klienti: zapnutí kraje, stav, poznámka a nový audit.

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

export function RequeueButton({ id }: { id: number }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  return (
    <Button
      variant="outline"
      disabled={pending}
      onClick={() =>
        startTransition(async () => {
          const result = await requeueProspect(id);
          if (result.ok) {
            toast.success("Podnik se prověří v příštím běhu.");
            router.refresh();
          } else {
            toast.error(result.message ?? "Podnik se nepodařilo zařadit k prověření.");
          }
        })
      }
    >
      Prověřit znovu
    </Button>
  );
}

export function ProspectNotes({ id, notes }: { id: number; notes: string | null }) {
  const [value, setValue] = useState(notes ?? "");
  const [pending, startTransition] = useTransition();
  const dirty = value !== (notes ?? "");
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        startTransition(async () => {
          const result = await saveProspectNotes(id, value);
          if (result.ok) toast.success("Poznámka uložena.");
          else toast.error(result.message ?? "Poznámku se nepodařilo uložit.");
        });
      }}
    >
      <label htmlFor={`notes-${id}`} className="sr-only">
        Poznámka k podniku
      </label>
      <textarea
        id={`notes-${id}`}
        value={value}
        maxLength={2000}
        rows={4}
        onChange={(event) => setValue(event.target.value)}
        placeholder="Kdy volat, s kým jste mluvili, co slíbili…"
        className="border-input bg-card focus-visible:border-ring focus-visible:ring-ring/30 rounded-lg border px-3 py-2 text-sm outline-none focus-visible:ring-3"
      />
      <Button type="submit" variant="outline" disabled={pending || !dirty} className="self-end">
        Uložit poznámku
      </Button>
    </form>
  );
}
