import { z } from "zod";

// ---------------------------------------------------------------------------------------
// Stavy CRM a AI zpracování
// ---------------------------------------------------------------------------------------

export const JOB_STATUSES = ["new", "contacted", "negotiating", "won", "lost", "archived"] as const;
export const JobStatusSchema = z.enum(JOB_STATUSES);
export type JobStatus = z.infer<typeof JobStatusSchema>;

export const JOB_STATUS_LABELS: Record<JobStatus, string> = {
  new: "K vyřízení",
  contacted: "Osloveno",
  negotiating: "V jednání",
  won: "Získáno",
  lost: "Neúspěch",
  archived: "Archiv / Nevhodné",
};

export const ANALYSIS_STATUSES = [
  "pending",
  "prefiltered",
  "triaged",
  "analyzed",
  "failed",
] as const;
export const AnalysisStatusSchema = z.enum(ANALYSIS_STATUSES);
export type AnalysisStatus = z.infer<typeof AnalysisStatusSchema>;

export const ANALYSIS_STATUS_LABELS: Record<AnalysisStatus, string> = {
  pending: "Čeká na AI",
  prefiltered: "Vyřazeno pre-filtrem",
  triaged: "Po triáži",
  analyzed: "Plně analyzováno",
  failed: "Chyba analýzy",
};

// ---------------------------------------------------------------------------------------
// Rozpočet, měna, jazyk
// ---------------------------------------------------------------------------------------

export const BUDGET_TYPES = ["fixed", "hourly", "unknown"] as const;
export const BudgetTypeSchema = z.enum(BUDGET_TYPES);
export type BudgetType = z.infer<typeof BudgetTypeSchema>;

export const CurrencySchema = z.string().regex(/^[A-Z]{3}$/, "Měna musí být ISO 4217 (např. CZK)");

/** Kód jazyka ISO 639-1 (cs, en, de …). */
export const LanguageCodeSchema = z.string().regex(/^[a-z]{2}$/, "Jazyk musí být ISO 639-1");

// ---------------------------------------------------------------------------------------
// Kategorie zakázek (odpovídají dovednostem v profilu)
// ---------------------------------------------------------------------------------------

export const JOB_CATEGORIES = [
  "copywriting",
  "translation",
  "seo",
  "web",
  "app",
  "scripting",
  "graphics",
  "photo",
  "video",
  "audio",
  "data",
  "automation",
  "bi",
  "research",
  "presentation",
  "other",
] as const;
export const JobCategorySchema = z.enum(JOB_CATEGORIES);
export type JobCategory = z.infer<typeof JobCategorySchema>;

export const JOB_CATEGORY_LABELS: Record<JobCategory, string> = {
  copywriting: "Texty a copywriting",
  translation: "Překlady",
  seo: "SEO",
  web: "Weby a landing pages",
  app: "Webové aplikace",
  scripting: "Skripty",
  graphics: "Grafika a loga",
  photo: "Úprava fotek",
  video: "Video",
  audio: "Audio a dabing",
  data: "Analýza dat",
  automation: "Automatizace",
  bi: "Power BI / reporting",
  research: "Rešerše a výzkum trhu",
  presentation: "Prezentace",
  other: "Ostatní",
};

// ---------------------------------------------------------------------------------------
// Normalizovaná poptávka – jednotný výstup všech adaptérů zdrojů
// ---------------------------------------------------------------------------------------

export const NormalizedJobSchema = z
  .object({
    externalId: z.string().trim().min(1).max(500),
    url: z.url().nullable(),
    title: z.string().trim().min(1).max(500),
    description: z.string().max(50_000),
    budgetMin: z.number().nonnegative().nullable(),
    budgetMax: z.number().nonnegative().nullable(),
    currency: CurrencySchema.nullable(),
    budgetType: BudgetTypeSchema,
    language: LanguageCodeSchema.nullable(),
    postedAt: z.iso.datetime({ offset: true }).nullable(),
    bidsCount: z.number().int().nonnegative().nullable(),
    raw: z.record(z.string(), z.unknown()),
  })
  .refine(
    (job) => job.budgetMin === null || job.budgetMax === null || job.budgetMax >= job.budgetMin,
    {
      message: "budgetMax musí být >= budgetMin",
      path: ["budgetMax"],
    },
  )
  .refine((job) => (job.budgetMin === null && job.budgetMax === null) || job.currency !== null, {
    message: "Rozpočet bez měny",
    path: ["currency"],
  });

export type NormalizedJob = z.infer<typeof NormalizedJobSchema>;
