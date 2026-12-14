"use client";

import { FIT_TAGS, type FitTag, type Outreach } from "@gig-radar/core/schemas";
import { Plus, Trash2 } from "lucide-react";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { saveOutreach } from "@/app/(app)/prospects/prospect-actions";
import { FIT_TAG_LABELS } from "@/components/prospect-labels";
import { Button } from "@/components/ui/button";

// Formulář balíčků služeb a podpisu pro zprávy k oslovení podniků.

type PackageDraft = Outreach["packages"][number];

const fieldClass =
  "border-input bg-card focus-visible:border-ring focus-visible:ring-ring/30 h-9 w-full rounded-lg border px-3 text-sm outline-none focus-visible:ring-3";

/** Strojový identifikátor z názvu balíčku („Nový web“ → „novy-web“). */
function slugify(label: string): string {
  return label
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 40);
}

function Field({
  label,
  children,
  className,
}: {
  label: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <label className={className ?? "flex flex-col gap-1"}>
      <span className="text-muted-foreground text-xs">{label}</span>
      {children}
    </label>
  );
}

export function OutreachForm({ initial }: { initial: Outreach }) {
  const router = useRouter();
  const [signature, setSignature] = useState(initial.signature);
  const [packages, setPackages] = useState<PackageDraft[]>(initial.packages);
  const [pending, startTransition] = useTransition();

  const updatePackage = (index: number, patch: Partial<PackageDraft>) =>
    setPackages((list) => list.map((item, i) => (i === index ? { ...item, ...patch } : item)));

  const toggleTag = (index: number, tag: FitTag) =>
    setPackages((list) =>
      list.map((item, i) =>
        i !== index
          ? item
          : {
              ...item,
              fitsFor: item.fitsFor.includes(tag)
                ? item.fitsFor.filter((value) => value !== tag)
                : [...item.fitsFor, tag],
            },
      ),
    );

  const submit = () =>
    startTransition(async () => {
      const payload = {
        signature,
        packages: packages.map((item) => ({ ...item, id: slugify(item.label) || item.id })),
      };
      const result = await saveOutreach(payload);
      if (result.ok) {
        toast.success("Uloženo");
        router.refresh();
      } else {
        toast.error(result.message ?? "Uložení se nepodařilo.");
      }
    });

  return (
    <form
      className="flex flex-col gap-6"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <section className="bg-card border-border flex flex-col gap-4 rounded-xl border p-5">
        <div>
          <h2 className="text-sm font-semibold">Podpis</h2>
          <p className="text-muted-foreground text-xs">Připojí se pod každou připravenou zprávu.</p>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Jméno">
            <input
              className={fieldClass}
              value={signature.name}
              maxLength={120}
              autoComplete="name"
              onChange={(event) => setSignature({ ...signature, name: event.target.value })}
            />
          </Field>
          <Field label="Telefon">
            <input
              className={fieldClass}
              value={signature.phone}
              maxLength={40}
              inputMode="tel"
              autoComplete="tel"
              onChange={(event) => setSignature({ ...signature, phone: event.target.value })}
            />
          </Field>
          <Field label="E-mail">
            <input
              className={fieldClass}
              type="email"
              value={signature.email}
              maxLength={200}
              autoComplete="email"
              onChange={(event) => setSignature({ ...signature, email: event.target.value })}
            />
          </Field>
          <Field label="Odkaz na ukázky práce">
            <input
              className={fieldClass}
              type="url"
              value={signature.portfolioUrl}
              maxLength={300}
              placeholder="https://"
              onChange={(event) => setSignature({ ...signature, portfolioUrl: event.target.value })}
            />
          </Field>
        </div>
      </section>

      <section className="flex flex-col gap-3">
        <div className="flex items-end justify-between gap-4">
          <div>
            <h2 className="text-sm font-semibold">Balíčky služeb</h2>
            <p className="text-muted-foreground text-xs">
              AI k podniku vybere balíček podle nalezených nedostatků a uvede jeho cenu.
            </p>
          </div>
          <Button
            type="button"
            variant="outline"
            disabled={packages.length >= 12}
            onClick={() =>
              setPackages((list) => [
                ...list,
                {
                  id: `balicek-${list.length + 1}`,
                  label: "",
                  description: "",
                  priceMinCzk: 0,
                  priceMaxCzk: 0,
                  billing: "one_time",
                  fitsFor: [],
                },
              ])
            }
          >
            <Plus className="size-4" aria-hidden="true" />
            Přidat balíček
          </Button>
        </div>

        {packages.length === 0 ? (
          <p className="text-muted-foreground border-border rounded-lg border border-dashed px-4 py-6 text-center text-sm">
            Zatím žádný balíček. Bez balíčků AI zprávu napíše bez ceny.
          </p>
        ) : null}

        {packages.map((item, index) => (
          <fieldset
            key={index}
            className="bg-card border-border flex flex-col gap-4 rounded-xl border p-5"
          >
            <legend className="sr-only">Balíček {index + 1}</legend>
            <div className="grid gap-4 sm:grid-cols-[minmax(0,1fr)_8rem_8rem_9rem_auto] sm:items-end">
              <Field label="Název">
                <input
                  className={fieldClass}
                  value={item.label}
                  maxLength={80}
                  required
                  onChange={(event) => updatePackage(index, { label: event.target.value })}
                />
              </Field>
              <Field label="Cena od (Kč)">
                <input
                  className={fieldClass}
                  type="number"
                  min={0}
                  step={500}
                  value={item.priceMinCzk}
                  onChange={(event) =>
                    updatePackage(index, { priceMinCzk: Number(event.target.value) || 0 })
                  }
                />
              </Field>
              <Field label="Cena do (Kč)">
                <input
                  className={fieldClass}
                  type="number"
                  min={0}
                  step={500}
                  value={item.priceMaxCzk}
                  onChange={(event) =>
                    updatePackage(index, { priceMaxCzk: Number(event.target.value) || 0 })
                  }
                />
              </Field>
              <Field label="Platba">
                <select
                  className={fieldClass}
                  value={item.billing}
                  onChange={(event) =>
                    updatePackage(index, {
                      billing: event.target.value === "monthly" ? "monthly" : "one_time",
                    })
                  }
                >
                  <option value="one_time">jednorázově</option>
                  <option value="monthly">měsíčně</option>
                </select>
              </Field>
              <Button
                type="button"
                variant="ghost"
                aria-label={`Odebrat balíček ${item.label || index + 1}`}
                onClick={() => setPackages((list) => list.filter((_, i) => i !== index))}
              >
                <Trash2 className="size-4" aria-hidden="true" />
              </Button>
            </div>
            <Field label="Co balíček obsahuje">
              <textarea
                className={`${fieldClass} h-auto py-2`}
                rows={2}
                maxLength={400}
                value={item.description}
                onChange={(event) => updatePackage(index, { description: event.target.value })}
              />
            </Field>
            <div className="flex flex-col gap-2">
              <span className="text-muted-foreground text-xs">Hodí se, když podnik</span>
              <div className="flex flex-wrap gap-x-4 gap-y-2">
                {FIT_TAGS.map((tag) => (
                  <label key={tag} className="inline-flex items-center gap-2 text-sm">
                    <input
                      type="checkbox"
                      className="accent-signal size-4"
                      checked={item.fitsFor.includes(tag)}
                      onChange={() => toggleTag(index, tag)}
                    />
                    {FIT_TAG_LABELS[tag]}
                  </label>
                ))}
              </div>
            </div>
          </fieldset>
        ))}
      </section>

      <Button type="submit" disabled={pending} className="self-start">
        {pending ? "Ukládám…" : "Uložit balíčky a podpis"}
      </Button>
    </form>
  );
}
