import { pino, type Logger, type LoggerOptions } from "pino";

export type { Logger } from "pino";

/**
 * Strukturovaný JSON logger. Každý záznam nese `component` a podle kontextu
 * `run_id`, `source`, `job_id`, `agent`, `route` – aby šel každý běh i LLM volání dohledat.
 */
export function createLogger(component: string, options: LoggerOptions = {}): Logger {
  return pino({
    level: process.env.LOG_LEVEL ?? "info",
    base: { app: "ai-gig-radar", component },
    timestamp: pino.stdTimeFunctions.isoTime,
    // Tajné hodnoty se do logu nikdy nedostanou, ani omylem
    redact: {
      paths: [
        "apiKey",
        "*.apiKey",
        "authorization",
        "*.authorization",
        "headers.authorization",
        "*.headers.authorization",
        "serviceRoleKey",
        "*.serviceRoleKey",
        "password",
        "*.password",
        "token",
        "*.token",
      ],
      censor: "[REDACTED]",
    },
    ...options,
  });
}
