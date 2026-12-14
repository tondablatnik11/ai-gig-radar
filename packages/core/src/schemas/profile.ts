import { z } from "zod";
import { JobCategorySchema, LanguageCodeSchema } from "./job";

// ---------------------------------------------------------------------------------------
// Profil "Můj AI stack & dovednosti" – vkládá se do každého LLM promptu
// ---------------------------------------------------------------------------------------

export const TOOL_CATEGORIES = [
  "llm",
  "coding",
  "image",
  "video",
  "audio",
  "automation",
  "data",
  "other",
] as const;
export const ToolCategorySchema = z.enum(TOOL_CATEGORIES);

export const SkillSchema = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  label: z.string().min(2),
  categories: z.array(JobCategorySchema).min(1),
  tools: z.array(ToolCategorySchema).min(1),
});

export const ToolSchema = z.object({
  name: z.string().min(1),
  category: ToolCategorySchema,
  note: z.string().optional(),
});

export const LANGUAGE_LEVELS = ["native", "C2", "C1", "B2", "B1", "A2", "A1"] as const;

export const EconomicsSchema = z
  .object({
    minHourlyRateCzk: z.number().positive(),
    targetHourlyRateCzk: z.number().positive(),
    /** Kurz cizí měny → CZK (ručně, s datem aktualizace) */
    fxRates: z.record(z.string().regex(/^[A-Z]{3}$/), z.number().positive()),
    fxUpdatedAt: z.iso.date(),
  })
  .refine((e) => e.targetHourlyRateCzk >= e.minHourlyRateCzk, {
    message: "Cílová sazba musí být >= minimální",
    path: ["targetHourlyRateCzk"],
  });

/** Váhy prioritního skóre (G6) – součet nemusí být 1, normalizuje se v kódu. */
export const PriorityWeightsSchema = z.object({
  feasibility: z.number().min(0).max(1),
  attractiveness: z.number().min(0).max(1),
  freshness: z.number().min(0).max(1),
  risk: z.number().min(0).max(1),
  competition: z.number().min(0).max(1),
});

/** Nedostatky podniku, na které balíček služeb odpovídá (AI podle nich vybírá nabídku). */
export const FIT_TAGS = [
  "no_website",
  "outdated_website",
  "no_mobile",
  "slow_website",
  "missing_booking",
  "weak_seo",
  "no_social",
  "weak_social",
] as const;
export type FitTag = (typeof FIT_TAGS)[number];

export const ServicePackageSchema = z
  .object({
    id: z.string().regex(/^[a-z0-9-]+$/),
    label: z.string().trim().min(2),
    description: z.string().trim().min(5).max(400),
    priceMinCzk: z.number().int().min(0),
    priceMaxCzk: z.number().int().min(0),
    billing: z.enum(["one_time", "monthly"]),
    fitsFor: z.array(z.enum(FIT_TAGS)).min(1),
  })
  .refine((item) => item.priceMaxCzk >= item.priceMinCzk, {
    message: "Maximální cena musí být >= minimální",
    path: ["priceMaxCzk"],
  });
export type ServicePackage = z.infer<typeof ServicePackageSchema>;

/** Podpis pod zprávou k oslovení podniku. */
export const SignatureSchema = z.object({
  name: z.string().trim().max(120).default(""),
  phone: z.string().trim().max(40).default(""),
  email: z.string().trim().max(200).default(""),
  portfolioUrl: z.string().trim().max(300).default(""),
});

export type Signature = z.infer<typeof SignatureSchema>;

export const OutreachSchema = z.object({
  signature: SignatureSchema,
  packages: z.array(ServicePackageSchema).max(12),
});
export type Outreach = z.infer<typeof OutreachSchema>;

export const ProfileDataSchema = z.object({
  skills: z.array(SkillSchema).min(1),
  tools: z.array(ToolSchema).min(1),
  economics: EconomicsSchema,
  capacity: z.object({
    hoursPerWeek: z.number().min(0).max(80),
  }),
  exclusions: z.object({
    keywords: z.array(z.string().trim().min(2)),
    categories: z.array(JobCategorySchema),
  }),
  languages: z
    .array(
      z.object({
        code: LanguageCodeSchema,
        level: z.enum(LANGUAGE_LEVELS),
      }),
    )
    .min(1),
  priorityWeights: PriorityWeightsSchema,
  /** Hledání klientů: balíčky služeb a podpis (starší verze profilu je nemají). */
  outreach: OutreachSchema.default({
    signature: { name: "", phone: "", email: "", portfolioUrl: "" },
    packages: [],
  }),
});

export type ProfileData = z.infer<typeof ProfileDataSchema>;
