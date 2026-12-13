import { createHash } from "node:crypto";
import { z } from "zod";
import { NormalizedJobSchema, type NormalizedJob } from "./schemas/job";

import { IMPORT_TEXT_LIMIT } from "./import-protocol";

// Serverová část ručního importu (validace formuláře, převod na NormalizedJob).
export * from "./import-protocol";

const optionalNumber = z.preprocess((value) => {
  if (typeof value !== "string") return value ?? null;
  const cleaned = value.replace(/[\s\u00a0]/g, "").replace(",", ".");
  return cleaned === "" ? null : Number(cleaned);
}, z.number().nonnegative().finite().nullable());

/** Data formuláře /import (FormData → objekt). */
export const ImportFormSchema = z
  .object({
    url: z.preprocess(
      (value) => (typeof value === "string" && value.trim() === "" ? null : value),
      z
        .url({ protocol: /^https?$/ })
        .max(2000)
        .nullable(),
    ),
    title: z.string().trim().min(3, "Vyplňte název poptávky").max(500),
    description: z.string().trim().min(20, "Popis je příliš krátký").max(IMPORT_TEXT_LIMIT),
    budgetMin: optionalNumber,
    budgetMax: optionalNumber,
    currency: z.enum(["CZK", "EUR", "USD"]),
    budgetType: z.enum(["fixed", "hourly", "unknown"]),
    language: z.enum(["cs", "sk", "en", "de", "auto"]),
  })
  .refine(
    (form) =>
      form.budgetMin === null || form.budgetMax === null || form.budgetMax >= form.budgetMin,
    {
      message: "Horní hranice rozpočtu musí být ≥ dolní",
      path: ["budgetMax"],
    },
  );
export type ImportForm = z.infer<typeof ImportFormSchema>;

/** Stabilní ID: stejná URL = stejná poptávka (opakovaný import ji jen aktualizuje). */
export function manualExternalId(form: Pick<ImportForm, "url" | "title" | "description">): string {
  const key = form.url ?? `${form.title}\n${form.description}`;
  return `manual-${createHash("sha256").update(key).digest("hex").slice(0, 24)}`;
}

export function importFormToJob(form: ImportForm, now: Date): NormalizedJob {
  const hasBudget = form.budgetMin !== null || form.budgetMax !== null;
  return NormalizedJobSchema.parse({
    externalId: manualExternalId(form),
    url: form.url,
    title: form.title,
    description: form.description,
    budgetMin: form.budgetMin,
    budgetMax: form.budgetMax,
    currency: hasBudget ? form.currency : null,
    budgetType: hasBudget ? form.budgetType : "unknown",
    language: form.language === "auto" ? null : form.language,
    postedAt: null,
    bidsCount: null,
    raw: {
      portal: "manual",
      importedAt: now.toISOString(),
      host: form.url ? new URL(form.url).host : null,
    },
  });
}
