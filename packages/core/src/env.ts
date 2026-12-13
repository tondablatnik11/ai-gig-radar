import { z } from "zod";

/** Chyba konfigurace – vypisuje jen názvy proměnných, nikdy jejich hodnoty. */
export class EnvError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "EnvError";
  }
}

const threshold = (fallback: number) => z.coerce.number().int().min(0).max(100).default(fallback);

// ---------------------------------------------------------------------------------------
// Veřejné proměnné (smí do klientského bundlu) – Supabase URL + publishable/anon klíč
// ---------------------------------------------------------------------------------------

export const PublicEnvSchema = z.object({
  NEXT_PUBLIC_SUPABASE_URL: z.url(),
  NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY: z.string().min(20),
});
export type PublicEnv = z.infer<typeof PublicEnvSchema>;

// ---------------------------------------------------------------------------------------
// Serverové proměnné (Vercel server, GitHub Actions, lokální CLI) – NIKDY do klienta
// ---------------------------------------------------------------------------------------

export const ServerEnvSchema = PublicEnvSchema.extend({
  SUPABASE_SERVICE_ROLE_KEY: z.string().min(20),
  APP_BASE_URL: z.url().default("http://localhost:3000"),
  LOG_LEVEL: z.enum(["trace", "debug", "info", "warn", "error", "fatal", "silent"]).default("info"),
  TRIAGE_THRESHOLD: threshold(75),
  DISPLAY_THRESHOLD: threshold(85),
  NOTIFY_THRESHOLD: threshold(95),
  DAILY_LLM_BUDGET_USD: z.coerce.number().min(0).default(0),
  DAILY_LLM_REQUEST_BUDGET: z.coerce.number().int().min(0).default(2000),
  /** Poptávky starší než N dní pre-filtr vyřadí. */
  MAX_JOB_AGE_DAYS: z.coerce.number().int().min(1).max(365).default(21),
  /** Časový rozpočet AI pipeline v jednom běhu (GitHub Actions job). */
  PIPELINE_TIME_BUDGET_SEC: z.coerce.number().int().min(10).max(3600).default(360),
});
export type ServerEnv = z.infer<typeof ServerEnvSchema>;

/** Pro skript zakládající vlastníka aplikace. */
export const SeedEnvSchema = ServerEnvSchema.extend({
  OWNER_EMAIL: z.email(),
});
export type SeedEnv = z.infer<typeof SeedEnvSchema>;

/**
 * Validuje proměnné prostředí podle schématu. Při chybě vyhodí EnvError
 * se seznamem problémů (bez hodnot, aby se do logu nedostala tajemství).
 */
export function parseEnv<T extends z.ZodType>(
  schema: T,
  source: Record<string, string | undefined> = process.env,
): z.infer<T> {
  // Prázdné řetězce bereme jako nenastavené, aby fungovaly výchozí hodnoty
  const cleaned = Object.fromEntries(
    Object.entries(source).filter(([, value]) => value !== undefined && value !== ""),
  );
  const result = schema.safeParse(cleaned);
  if (!result.success) {
    const problems = result.error.issues
      .map((issue) => `  - ${issue.path.join(".") || "(root)"}: ${issue.message}`)
      .join("\n");
    throw new EnvError(`Neplatná konfigurace prostředí:\n${problems}`);
  }
  return result.data;
}
