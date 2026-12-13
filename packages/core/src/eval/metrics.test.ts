import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { classificationMetrics, confusionMatrix, EvalCasesFileSchema } from "./metrics";

describe("metriky evalu – ručně spočítané", () => {
  // 4 vhodné (skóre 90, 86, 80, 40), 4 nevhodné (88, 50, 20, 10), 1 bez výsledku
  const predictions = [
    { expected: "suitable", score: 90 },
    { expected: "suitable", score: 86 },
    { expected: "suitable", score: 80 },
    { expected: "suitable", score: 40 },
    { expected: "unsuitable", score: 88 },
    { expected: "unsuitable", score: 50 },
    { expected: "unsuitable", score: 20 },
    { expected: "unsuitable", score: 10 },
    { expected: "suitable", score: null },
  ] as const;

  it("práh 85: TP 2, FP 1, FN 2, TN 3 → P 0,667, R 0,5, F1 0,571", () => {
    const matrix = confusionMatrix(predictions, 85);
    expect(matrix).toEqual({ tp: 2, fp: 1, fn: 2, tn: 3 });
    expect(classificationMetrics(matrix)).toEqual({
      precision: 0.667,
      recall: 0.5,
      f1: 0.572,
      accuracy: 0.625,
    });
  });

  it("práh 75: TP 3, FP 1, FN 1, TN 3 → P 0,75, R 0,75", () => {
    expect(classificationMetrics(confusionMatrix(predictions, 75))).toMatchObject({
      precision: 0.75,
      recall: 0.75,
    });
  });

  it("bez kladných predikcí je precision nedefinovaná (null), ne 0", () => {
    expect(classificationMetrics({ tp: 0, fp: 0, fn: 2, tn: 1 })).toEqual({
      precision: null,
      recall: 0,
      f1: null,
      accuracy: 0.333,
    });
  });
});

describe("eval/cases.json", () => {
  it("má ≥ 30 validních případů s mixem CZ/EN, hodinových/fixních, bez rozpočtu a injekce", () => {
    const file = EvalCasesFileSchema.parse(
      JSON.parse(readFileSync(new URL("../../../../eval/cases.json", import.meta.url), "utf8")),
    );
    const cases = file.cases;
    expect(cases.length).toBeGreaterThanOrEqual(30);
    const count = (predicate: (item: (typeof cases)[number]) => boolean) =>
      cases.filter(predicate).length;
    expect(count((item) => item.expected === "suitable")).toBeGreaterThanOrEqual(10);
    expect(count((item) => item.expected === "unsuitable")).toBeGreaterThanOrEqual(10);
    expect(count((item) => item.tags.includes("borderline"))).toBeGreaterThanOrEqual(5);
    expect(count((item) => item.tags.includes("injection"))).toBeGreaterThanOrEqual(2);
    expect(count((item) => item.job.language === "cs")).toBeGreaterThanOrEqual(10);
    expect(count((item) => item.job.language === "en")).toBeGreaterThanOrEqual(10);
    expect(count((item) => item.job.budgetType === "hourly")).toBeGreaterThanOrEqual(4);
    expect(count((item) => item.job.budgetType === "unknown")).toBeGreaterThanOrEqual(4);
  });
});
