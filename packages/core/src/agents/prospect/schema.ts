import { z } from "zod";

// Výstup agenta „prospect“: příležitost, zjištění opřená o kontroly, nabídka a zpráva.

export const PROSPECT_PRIORITIES = ["high", "medium", "low"] as const;

export const ProspectOutputSchema = z.object({
  opportunity_score: z.number().int().min(0).max(100),
  findings: z
    .array(
      z.object({
        check_id: z.string(),
        text: z.string().max(220),
      }),
    )
    .max(6),
  improvements: z
    .array(
      z.object({
        what: z.string().max(160),
        how: z.string().max(300),
        priority: z.enum(PROSPECT_PRIORITIES),
        hours: z.number().min(0).max(200),
      }),
    )
    .max(6),
  offer: z.object({
    package_ids: z.array(z.string()).max(2),
    price_min_czk: z.number().int().nullable(),
    price_max_czk: z.number().int().nullable(),
    note: z.string().max(300),
  }),
  message: z.object({
    subject: z.string().max(90),
    body: z.string().max(1200),
  }),
  call_script: z.array(z.string().max(200)).min(3).max(5),
});

export type ProspectOutput = z.infer<typeof ProspectOutputSchema>;

export type ProspectVerdict = "strong" | "maybe" | "skip";
