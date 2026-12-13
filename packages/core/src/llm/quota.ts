import type { Limits } from "./config";

// ---------------------------------------------------------------------------------------
// Kvóty free tierů: minutové limity (RPM/TPM) klouzavým oknem 60 s, denní (RPD/TPD)
// počítadlem od půlnoci UTC s rezervou. Denní stav se při startu dosype z tabulky
// llm_calls, takže limit drží i napříč běhy (GitHub Actions, lokální CLI).
// ---------------------------------------------------------------------------------------

export type QuotaReason = "rpm" | "tpm" | "rpd" | "tpd" | "cooldown" | "disabled";

export interface QuotaDenial {
  key: string;
  reason: QuotaReason;
  /** Za jak dlouho má smysl to zkusit znovu; null = dnes už ne (nebo nikdy). */
  retryAfterMs: number | null;
}

export interface DailyUsage {
  requests: number;
  tokens: number;
}

interface Bucket {
  limits: Limits;
  window: { at: number; tokens: number }[];
  day: string;
  daily: DailyUsage;
  cooldownUntil: number;
  disabledReason: string | null;
}

const MINUTE_MS = 60_000;

export const utcDayKey = (ms: number): string => new Date(ms).toISOString().slice(0, 10);

const msUntilNextUtcDay = (ms: number): number => {
  const date = new Date(ms);
  return Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate() + 1) - ms;
};

export class QuotaManager {
  private readonly buckets = new Map<string, Bucket>();
  private readonly now: () => number;
  private readonly dailyReserve: number;

  constructor(options: { now?: () => number; dailyReserve?: number } = {}) {
    this.now = options.now ?? Date.now;
    this.dailyReserve = options.dailyReserve ?? 0.1;
  }

  /** Zaregistruje limity (klíče route:<id> a provider:<id>). */
  configure(limits: ReadonlyMap<string, Limits>): void {
    for (const [key, value] of limits) {
      const bucket = this.bucket(key);
      bucket.limits = value;
    }
  }

  /** Dosype dnešní spotřebu (např. z llm_calls), aby denní limity platily napříč běhy. */
  seedDaily(key: string, usage: DailyUsage): void {
    const bucket = this.bucket(key);
    bucket.daily = { requests: usage.requests, tokens: usage.tokens };
  }

  /**
   * Smí se teď zavolat? Kontroluje všechny klíče (route + sdílený limit providera).
   * `estimatedTokens` = odhad vstupu + výstupu pro TPM/TPD.
   */
  check(keys: readonly string[], estimatedTokens: number): QuotaDenial | null {
    const now = this.now();
    for (const key of keys) {
      const bucket = this.bucket(key);
      this.rollDay(bucket, now);
      this.prune(bucket, now);
      const { limits } = bucket;

      if (bucket.disabledReason !== null) return { key, reason: "disabled", retryAfterMs: null };
      if (bucket.cooldownUntil > now) {
        return { key, reason: "cooldown", retryAfterMs: bucket.cooldownUntil - now };
      }

      if (limits.rpd !== undefined && bucket.daily.requests + 1 > this.dailyCap(limits.rpd)) {
        return { key, reason: "rpd", retryAfterMs: null };
      }
      if (
        limits.tpd !== undefined &&
        bucket.daily.tokens + estimatedTokens > this.dailyCap(limits.tpd)
      ) {
        return { key, reason: "tpd", retryAfterMs: null };
      }

      const oldest = bucket.window[0];
      const untilOldestExpires = oldest ? oldest.at + MINUTE_MS - now : 0;
      if (limits.rpm !== undefined && bucket.window.length + 1 > limits.rpm) {
        return { key, reason: "rpm", retryAfterMs: Math.max(untilOldestExpires, 0) };
      }
      if (limits.tpm !== undefined && bucket.window.length > 0) {
        const used = bucket.window.reduce((sum, entry) => sum + entry.tokens, 0);
        if (used + estimatedTokens > limits.tpm) {
          return {
            key,
            reason: "tpm",
            retryAfterMs: this.msUntilTokensFit(bucket, now, estimatedTokens),
          };
        }
      }
    }
    return null;
  }

  /** Zapíše provedené volání (skutečné tokeny) do všech klíčů. */
  record(keys: readonly string[], tokens: number): void {
    const now = this.now();
    for (const key of keys) {
      const bucket = this.bucket(key);
      this.rollDay(bucket, now);
      bucket.window.push({ at: now, tokens });
      bucket.daily.requests += 1;
      bucket.daily.tokens += tokens;
    }
  }

  /** Po 429: route se do uplynutí doby nevolá. */
  cooldown(key: string, ms: number): void {
    const bucket = this.bucket(key);
    bucket.cooldownUntil = Math.max(bucket.cooldownUntil, this.now() + ms);
  }

  /** Trvale vyřadí route pro tento proces (např. 401 – neplatný klíč). */
  disable(key: string, reason: string): void {
    this.bucket(key).disabledReason = reason;
  }

  /** Stav pro výpisy (probe, eval, logy). */
  snapshot(key: string): { daily: DailyUsage; inLastMinute: number; limits: Limits } {
    const now = this.now();
    const bucket = this.bucket(key);
    this.rollDay(bucket, now);
    this.prune(bucket, now);
    return {
      daily: { ...bucket.daily },
      inLastMinute: bucket.window.length,
      limits: bucket.limits,
    };
  }

  /** Čas do další půlnoci UTC (reset denních limitů). */
  msUntilDailyReset(): number {
    return msUntilNextUtcDay(this.now());
  }

  private dailyCap(limit: number): number {
    return Math.max(1, Math.floor(limit * (1 - this.dailyReserve)));
  }

  private bucket(key: string): Bucket {
    let bucket = this.buckets.get(key);
    if (!bucket) {
      bucket = {
        limits: {},
        window: [],
        day: utcDayKey(this.now()),
        daily: { requests: 0, tokens: 0 },
        cooldownUntil: 0,
        disabledReason: null,
      };
      this.buckets.set(key, bucket);
    }
    return bucket;
  }

  private rollDay(bucket: Bucket, now: number): void {
    const day = utcDayKey(now);
    if (bucket.day !== day) {
      bucket.day = day;
      bucket.daily = { requests: 0, tokens: 0 };
    }
  }

  private prune(bucket: Bucket, now: number): void {
    while (bucket.window[0] && bucket.window[0].at + MINUTE_MS <= now) bucket.window.shift();
  }

  /** Za jak dlouho vyprší dost starých záznamů, aby se odhad vešel do TPM. */
  private msUntilTokensFit(bucket: Bucket, now: number, estimatedTokens: number): number {
    const tpm = bucket.limits.tpm ?? Number.POSITIVE_INFINITY;
    let used = bucket.window.reduce((sum, entry) => sum + entry.tokens, 0);
    for (const entry of bucket.window) {
      used -= entry.tokens;
      if (used + estimatedTokens <= tpm) return Math.max(entry.at + MINUTE_MS - now, 0);
    }
    return MINUTE_MS;
  }
}
