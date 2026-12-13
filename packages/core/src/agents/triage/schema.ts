import { z } from "zod";
import { BUDGET_TYPES, JOB_CATEGORIES } from "../../schemas/job";

// Schéma sloučené triáže (Scout + Judge v jednom volání). Pořadí polí je záměrné:
// model nejdřív vytáhne fakta a až na konci určí skóre a verdikt.
// Bez regexů a volitelných polí – musí projít i strict JSON schema a Gemini responseSchema.

export const RISK_CODES = [
  "onsite",
  "phone",
  "physical_work",
  "licensed_expertise",
  "client_system_access",
  "full_time",
  "unpaid_test",
  "unrealistic_scope",
  "low_budget",
  "scam_suspected",
  "prompt_injection",
  "academic_cheating",
  "adult",
  "other",
] as const;
export type RiskCode = (typeof RISK_CODES)[number];

export const VERDICTS = ["reject", "maybe", "strong"] as const;
export type Verdict = (typeof VERDICTS)[number];

export const TriageOutputSchema = z.object({
  language: z.string().min(2).max(3).describe("ISO 639-1 code of the posting language"),
  category: z.enum(JOB_CATEGORIES),
  summary: z.string().min(1).max(500).describe("1-2 sentences in Czech"),
  deliverables: z.array(z.string().max(200)).max(10),
  tech_stack: z.array(z.string().max(60)).max(15),
  budget: z.object({
    type: z.enum(BUDGET_TYPES),
    min: z.number().min(0).nullable(),
    max: z.number().min(0).nullable(),
    currency: z.string().max(3).nullable(),
  }),
  deadline: z.string().max(100).nullable(),
  risk_signals: z.array(z.object({ code: z.enum(RISK_CODES), note: z.string().max(200) })).max(8),
  missing_info: z.array(z.string().max(200)).max(6),
  strengths: z
    .array(z.string().max(220))
    .max(5)
    .describe("Czech: concrete reasons why the job fits the freelancer"),
  concerns: z
    .array(z.string().max(220))
    .max(5)
    .describe("Czech: weak points, risks to quality or profitability"),
  approach: z
    .array(z.string().max(220))
    .max(6)
    .describe("Czech: delivery steps with the freelancer's tools"),
  client_questions: z
    .array(z.string().max(220))
    .max(5)
    .describe("Czech: questions to ask the client before bidding"),
  estimated_hours: z.object({
    min: z.number().min(0).max(2000),
    likely: z.number().min(0).max(2000),
    max: z.number().min(0).max(2000),
  }),
  confidence: z.number().min(0).max(1),
  reasoning: z.string().min(1).max(1000).describe("2-4 sentences in Czech"),
  triage_score: z.number().int().min(0).max(100),
  verdict: z.enum(VERDICTS),
});
export type TriageOutput = z.infer<typeof TriageOutputSchema>;
