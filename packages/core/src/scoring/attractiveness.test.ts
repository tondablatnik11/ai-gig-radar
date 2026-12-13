import { describe, expect, it } from "vitest";
import { computeAttractiveness, notificationDecision, type BudgetInput } from "./attractiveness";

// Profil pro testy: min 500 Kč/h, cíl 900 Kč/h, EUR 25, USD 23
const economics = {
  minHourlyRateCzk: 500,
  targetHourlyRateCzk: 900,
  fxRates: { CZK: 1, EUR: 25, USD: 23 },
};

const fixed = (min: number | null, max: number | null, currency: string | null): BudgetInput => ({
  budgetMin: min,
  budgetMax: max,
  currency,
  budgetType: "fixed",
});
const hourly = (min: number | null, max: number | null, currency: string): BudgetInput => ({
  budgetMin: min,
  budgetMax: max,
  currency,
  budgetType: "hourly",
});

describe("computeAttractiveness – ručně spočítané případy", () => {
  it("fixní 10 000 Kč / 10 h = 1 000 Kč/h → high", () => {
    expect(computeAttractiveness(fixed(10_000, 10_000, "CZK"), 10, economics)).toEqual({
      attractiveness: "high",
      effectiveHourlyRateCzk: 1000,
      budgetCzk: 10_000,
      reason: "rate_at_or_above_target",
    });
  });

  it("fixní 500 USD × 23 = 11 500 Kč / 20 h = 575 Kč/h → ok", () => {
    const result = computeAttractiveness(fixed(500, 500, "USD"), 20, economics);
    expect(result.budgetCzk).toBe(11_500);
    expect(result.effectiveHourlyRateCzk).toBe(575);
    expect(result.attractiveness).toBe("ok");
  });

  it("rozsah 400–600 USD → střed 500 × 23 = 11 500 Kč / 10 h = 1 150 Kč/h → high", () => {
    const result = computeAttractiveness(fixed(400, 600, "USD"), 10, economics);
    expect(result.effectiveHourlyRateCzk).toBe(1150);
    expect(result.attractiveness).toBe("high");
  });

  it("jen horní hranice 3 000 Kč / 8 h = 375 Kč/h → low", () => {
    const result = computeAttractiveness(fixed(null, 3_000, "CZK"), 8, economics);
    expect(result.effectiveHourlyRateCzk).toBe(375);
    expect(result.attractiveness).toBe("low");
  });

  it("fixní 2 000 Kč / 3 h = 666,67 Kč/h (zaokrouhlení na haléře) → ok", () => {
    expect(
      computeAttractiveness(fixed(2_000, 2_000, "CZK"), 3, economics).effectiveHourlyRateCzk,
    ).toBe(666.67);
  });

  it("hodinová 30 EUR = 750 Kč/h, bez dělení hodinami → ok", () => {
    const result = computeAttractiveness(hourly(30, 30, "EUR"), 40, economics);
    expect(result.effectiveHourlyRateCzk).toBe(750);
    expect(result.attractiveness).toBe("ok");
  });

  it("hodinová 15–25 USD → střed 20 × 23 = 460 Kč/h → low", () => {
    const result = computeAttractiveness(hourly(15, 25, "USD"), null, economics);
    expect(result.effectiveHourlyRateCzk).toBe(460);
    expect(result.attractiveness).toBe("low");
  });
});

describe("computeAttractiveness – hraniční hodnoty", () => {
  it("přesně minimální sazba 500 Kč/h → ok", () => {
    expect(computeAttractiveness(hourly(500, 500, "CZK"), null, economics).attractiveness).toBe(
      "ok",
    );
  });
  it("499,99 Kč/h → low", () => {
    expect(
      computeAttractiveness(hourly(499.99, 499.99, "CZK"), null, economics).attractiveness,
    ).toBe("low");
  });
  it("přesně cílová sazba 900 Kč/h → high", () => {
    expect(computeAttractiveness(fixed(9_000, 9_000, "CZK"), 10, economics).attractiveness).toBe(
      "high",
    );
  });
  it("899,99 Kč/h → ok", () => {
    expect(
      computeAttractiveness(hourly(899.99, 899.99, "CZK"), null, economics).attractiveness,
    ).toBe("ok");
  });
});

describe("computeAttractiveness – neznámé vstupy nejsou nula", () => {
  it("neuvedený rozpočet („nabídněte cenu“) → unknown, ne low", () => {
    const result = computeAttractiveness(
      { budgetMin: null, budgetMax: null, currency: null, budgetType: "unknown" },
      10,
      economics,
    );
    expect(result).toEqual({
      attractiveness: "unknown",
      effectiveHourlyRateCzk: null,
      budgetCzk: null,
      reason: "budget_not_stated",
    });
  });
  it("typ fixed bez částky → unknown", () => {
    expect(computeAttractiveness(fixed(null, null, "CZK"), 10, economics).reason).toBe(
      "budget_not_stated",
    );
  });
  it("měna bez kurzu v profilu (GBP) → unknown", () => {
    expect(computeAttractiveness(fixed(100, 100, "GBP"), 2, economics).reason).toBe(
      "unknown_currency",
    );
  });
  it("fixní zakázka bez odhadu hodin (nebo 0 h) → unknown", () => {
    expect(computeAttractiveness(fixed(5_000, 5_000, "CZK"), null, economics).reason).toBe(
      "hours_unknown",
    );
    expect(computeAttractiveness(fixed(5_000, 5_000, "CZK"), 0, economics).attractiveness).toBe(
      "unknown",
    );
  });
});

describe("notificationDecision", () => {
  const base = { notifyThreshold: 95, riskLevel: null };
  it("neuvedený rozpočet notifikaci neblokuje a je označený", () => {
    expect(notificationDecision({ ...base, score: 96, attractiveness: "unknown" })).toEqual({
      notify: true,
      budgetNotStated: true,
      reason: "ok",
    });
  });
  it("ok i high projdou, low ne", () => {
    expect(notificationDecision({ ...base, score: 95, attractiveness: "ok" }).notify).toBe(true);
    expect(notificationDecision({ ...base, score: 99, attractiveness: "high" }).notify).toBe(true);
    expect(notificationDecision({ ...base, score: 99, attractiveness: "low" }).reason).toBe(
      "attractiveness_low",
    );
  });
  it("skóre pod prahem nebo vysoké riziko → bez notifikace", () => {
    expect(notificationDecision({ ...base, score: 94, attractiveness: "high" }).notify).toBe(false);
    expect(
      notificationDecision({
        notifyThreshold: 95,
        score: 99,
        attractiveness: "high",
        riskLevel: "high",
      }).reason,
    ).toBe("risk_high");
  });
});
