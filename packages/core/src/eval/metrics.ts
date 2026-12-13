import { z } from "zod";
import { BUDGET_TYPES } from "../schemas/job";

// ---------------------------------------------------------------------------------------
// Eval: případy s ručně určeným verdiktem a metriky pro třídu „vhodné“.
// ---------------------------------------------------------------------------------------

export const EXPECTED_VERDICTS = ["suitable", "unsuitable"] as const;
export type ExpectedVerdict = (typeof EXPECTED_VERDICTS)[number];

export const EvalCaseSchema = z.object({
  slug: z.string().regex(/^[a-z0-9-]+$/),
  expected: z.enum(EXPECTED_VERDICTS),
  tags: z.array(z.string()).default([]),
  note: z.string(),
  job: z.object({
    title: z.string().min(1),
    description: z.string().min(1),
    budgetMin: z.number().nullable(),
    budgetMax: z.number().nullable(),
    currency: z.string().nullable(),
    budgetType: z.enum(BUDGET_TYPES),
    language: z.string().nullable(),
  }),
});
export type EvalCase = z.infer<typeof EvalCaseSchema>;

export const EvalCasesFileSchema = z
  .object({ $comment: z.string().optional(), cases: z.array(EvalCaseSchema).min(30) })
  .refine((file) => new Set(file.cases.map((item) => item.slug)).size === file.cases.length, {
    message: "Slugy případů musí být unikátní",
  });

export interface Confusion {
  tp: number;
  fp: number;
  fn: number;
  tn: number;
}

export interface Prediction {
  expected: ExpectedVerdict;
  /** null = model nedal výsledek (chyba / limit) – do matice se nepočítá. */
  score: number | null;
}

/** Matice záměn pro třídu „vhodné“ (skóre ≥ threshold). */
export function confusionMatrix(predictions: readonly Prediction[], threshold: number): Confusion {
  const matrix: Confusion = { tp: 0, fp: 0, fn: 0, tn: 0 };
  for (const prediction of predictions) {
    if (prediction.score === null) continue;
    const predicted = prediction.score >= threshold;
    const actual = prediction.expected === "suitable";
    if (predicted && actual) matrix.tp += 1;
    else if (predicted) matrix.fp += 1;
    else if (actual) matrix.fn += 1;
    else matrix.tn += 1;
  }
  return matrix;
}

export interface ClassificationMetrics {
  precision: number | null;
  recall: number | null;
  f1: number | null;
  accuracy: number | null;
}

const ratio = (a: number, b: number) => (b === 0 ? null : Math.round((a / b) * 1000) / 1000);

export function classificationMetrics(matrix: Confusion): ClassificationMetrics {
  const precision = ratio(matrix.tp, matrix.tp + matrix.fp);
  const recall = ratio(matrix.tp, matrix.tp + matrix.fn);
  const f1 =
    precision === null || recall === null || precision + recall === 0
      ? null
      : Math.round(((2 * precision * recall) / (precision + recall)) * 1000) / 1000;
  const total = matrix.tp + matrix.fp + matrix.fn + matrix.tn;
  return { precision, recall, f1, accuracy: ratio(matrix.tp + matrix.tn, total) };
}
