import { pino, type DestinationStream, type Logger, type LoggerOptions } from "pino";

export type { Logger } from "pino";

/** Tajné hodnoty – do logu se nedostanou nikdy, ani omylem. */
const SECRET_KEYS = [
  "apiKey",
  "authorization",
  "serviceRoleKey",
  "password",
  "token",
  "access_token",
  "refresh_token",
];

/**
 * Obsahová pole. Repo je veřejné a logy GitHub Actions vidí kdokoli: nikdy se nelogují
 * texty poptávek, pitche, prompty, raw odpovědi LLM ani obsah profilu (sazby, nástroje).
 * Loguje se jen ID, agent, route, tokeny, latence, status a krátké kódy chyb.
 * Redakce je druhá pojistka – kód má obsah do logu vůbec neposílat.
 */
export const CONTENT_KEYS = [
  "title",
  "description",
  "prompt",
  "system",
  "instructions",
  "messages",
  "text",
  "output",
  "rawText",
  "raw",
  "pitch",
  "pitch_text",
  "pitchText",
  "profile",
  "economics",
  "reasoning",
  "missing_info",
  "email",
];

const redactPaths = [...SECRET_KEYS, ...CONTENT_KEYS].flatMap((key) => [key, `*.${key}`]);

/**
 * Strukturovaný JSON logger. Každý záznam nese `component` a podle kontextu
 * `run_id`, `source`, `job_id`, `agent`, `route` – aby šel každý běh i LLM volání dohledat.
 */
export function createLogger(
  component: string,
  options: LoggerOptions = {},
  destination?: DestinationStream,
): Logger {
  const config: LoggerOptions = {
    level: process.env.LOG_LEVEL ?? "info",
    base: { app: "ai-gig-radar", component },
    timestamp: pino.stdTimeFunctions.isoTime,
    redact: { paths: redactPaths, censor: "[REDACTED]" },
    ...options,
  };
  return destination ? pino(config, destination) : pino(config);
}
