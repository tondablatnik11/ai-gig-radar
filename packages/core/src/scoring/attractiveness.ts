import type { BudgetType } from "../schemas/job";

// ---------------------------------------------------------------------------------------
// Atraktivita zakázky – deterministicky v kódu, nikdy v LLM.
// LLM dodá jen odhad hodin; kód přepočte rozpočet do CZK a porovná efektivní sazbu
// s minimální a cílovou sazbou z profilu.
// ---------------------------------------------------------------------------------------

export const ATTRACTIVENESS_LEVELS = ["low", "ok", "high", "unknown"] as const;
export type Attractiveness = (typeof ATTRACTIVENESS_LEVELS)[number];

export type AttractivenessReason =
  | "rate_below_min"
  | "rate_between_min_and_target"
  | "rate_at_or_above_target"
  | "budget_not_stated"
  | "unknown_currency"
  | "hours_unknown";

export interface BudgetInput {
  budgetMin: number | null;
  budgetMax: number | null;
  currency: string | null;
  budgetType: BudgetType;
}

export interface EconomicsInput {
  minHourlyRateCzk: number;
  targetHourlyRateCzk: number;
  fxRates: Record<string, number>;
}

export interface AttractivenessResult {
  attractiveness: Attractiveness;
  effectiveHourlyRateCzk: number | null;
  /** Rozpočet převedený do CZK (střed rozsahu), u hodinových zakázek sazba. */
  budgetCzk: number | null;
  reason: AttractivenessReason;
}

const round2 = (value: number) => Math.round(value * 100) / 100;

/** Reprezentativní částka: střed rozsahu, případně jediná uvedená hranice. */
export function budgetMidpoint(min: number | null, max: number | null): number | null {
  if (min !== null && max !== null) return (min + max) / 2;
  return min ?? max;
}

/**
 * Vypočte atraktivitu.
 * - fixed: efektivní sazba = rozpočet v CZK / pravděpodobné hodiny,
 * - hourly: sazba se bere přímo (bez dělení),
 * - neuvedený rozpočet („nabídněte cenu“) = `unknown`, nikdy ne nula ani `low`.
 * Hranice: sazba < min → low; min ≤ sazba < cíl → ok; sazba ≥ cíl → high.
 */
export function computeAttractiveness(
  budget: BudgetInput,
  hoursLikely: number | null,
  economics: EconomicsInput,
): AttractivenessResult {
  const amount = budgetMidpoint(budget.budgetMin, budget.budgetMax);
  if (budget.budgetType === "unknown" || amount === null || amount <= 0) {
    return unknown("budget_not_stated");
  }
  const rate = budget.currency === null ? undefined : economics.fxRates[budget.currency];
  if (rate === undefined) return unknown("unknown_currency");

  const budgetCzk = round2(amount * rate);
  let effective: number;
  if (budget.budgetType === "hourly") {
    effective = budgetCzk;
  } else {
    if (hoursLikely === null || !(hoursLikely > 0)) {
      return { ...unknown("hours_unknown"), budgetCzk };
    }
    effective = round2(budgetCzk / hoursLikely);
  }

  if (effective < economics.minHourlyRateCzk) {
    return {
      attractiveness: "low",
      effectiveHourlyRateCzk: effective,
      budgetCzk,
      reason: "rate_below_min",
    };
  }
  if (effective < economics.targetHourlyRateCzk) {
    return {
      attractiveness: "ok",
      effectiveHourlyRateCzk: effective,
      budgetCzk,
      reason: "rate_between_min_and_target",
    };
  }
  return {
    attractiveness: "high",
    effectiveHourlyRateCzk: effective,
    budgetCzk,
    reason: "rate_at_or_above_target",
  };
}

function unknown(reason: AttractivenessReason): AttractivenessResult {
  return { attractiveness: "unknown", effectiveHourlyRateCzk: null, budgetCzk: null, reason };
}

/** Atraktivity, které nebrání notifikaci – neuvedený rozpočet zakázku neblokuje. */
export const NOTIFIABLE_ATTRACTIVENESS: readonly Attractiveness[] = ["ok", "high", "unknown"];

export interface NotificationDecision {
  notify: boolean;
  /** Označení do zprávy, když zadavatel cenu neuvedl. */
  budgetNotStated: boolean;
  reason: "score_below_threshold" | "attractiveness_low" | "risk_high" | "ok";
}

/** Pravidlo notifikace: skóre ≥ NOTIFY_THRESHOLD, atraktivita ok/high/unknown, riziko není high. */
export function notificationDecision(input: {
  score: number | null;
  attractiveness: Attractiveness | null;
  riskLevel: string | null;
  notifyThreshold: number;
}): NotificationDecision {
  const budgetNotStated = input.attractiveness === "unknown" || input.attractiveness === null;
  if (input.score === null || input.score < input.notifyThreshold) {
    return { notify: false, budgetNotStated, reason: "score_below_threshold" };
  }
  if (!NOTIFIABLE_ATTRACTIVENESS.includes(input.attractiveness ?? "unknown")) {
    return { notify: false, budgetNotStated, reason: "attractiveness_low" };
  }
  if (input.riskLevel === "high") return { notify: false, budgetNotStated, reason: "risk_high" };
  return { notify: true, budgetNotStated, reason: "ok" };
}
