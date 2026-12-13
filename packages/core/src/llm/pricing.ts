import type { Pricing } from "./config";

/** Cena volání v USD podle ceníku route. Free tier (bez ceníku) = 0. */
export function costUsd(
  pricing: Pricing | undefined,
  tokensIn: number | null,
  tokensOut: number | null,
): number {
  if (!pricing) return 0;
  const input = ((tokensIn ?? 0) / 1_000_000) * pricing.inputPerMTokUsd;
  const output = ((tokensOut ?? 0) / 1_000_000) * pricing.outputPerMTokUsd;
  // numeric(12, 6) v DB
  return Math.round((input + output) * 1_000_000) / 1_000_000;
}

/** Hrubý odhad tokenů z délky textu (≈ 3,5 znaku na token pro CZ/EN mix). */
export function estimateTokens(text: string): number {
  return Math.ceil(text.length / 3.5);
}
