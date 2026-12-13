import { APICallError, RetryError } from "ai";

/** Stav jednoho LLM volání – odpovídá CHECK v tabulce llm_calls. */
export const LLM_CALL_STATUSES = [
  "ok",
  "rate_limited",
  "http_error",
  "timeout",
  "invalid_json",
  "rejected",
] as const;
export type LlmCallStatus = (typeof LLM_CALL_STATUSES)[number];

export interface ClassifiedError {
  status: Exclude<LlmCallStatus, "ok" | "invalid_json">;
  httpStatus: number | null;
  /** Doba z Retry-After (nebo podobné hlavičky), pokud ji provider poslal. */
  retryAfterMs: number | null;
  /** Neplatný/odebraný klíč – route se do konce procesu nevolá. */
  disableRoute: boolean;
  message: string;
}

const MAX_MESSAGE = 300;

/** Zkrácená chybová zpráva bez řídicích znaků (do logu a DB). */
export function shortMessage(value: unknown): string {
  const text = value instanceof Error ? value.message : String(value);
  return text.replace(/\s+/g, " ").trim().slice(0, MAX_MESSAGE);
}

/** Groq/OpenAI formát "1m2.5s", "350ms", "7.66s". */
function parseDurationToken(value: string): number | null {
  const pattern = /(\d+(?:\.\d+)?)(ms|h|m|s)/g;
  let total = 0;
  let matched = false;
  for (const match of value.matchAll(pattern)) {
    matched = true;
    const amount = Number(match[1]);
    const unit = match[2];
    total +=
      unit === "ms"
        ? amount
        : unit === "s"
          ? amount * 1000
          : unit === "m"
            ? amount * 60_000
            : amount * 3_600_000;
  }
  return matched ? Math.ceil(total) : null;
}

/**
 * Doba čekání z hlaviček odpovědi: retry-after-ms, retry-after (sekundy nebo HTTP datum),
 * případně x-ratelimit-reset-* (Groq). Vrací null, když nic použitelného nepřišlo.
 */
export function parseRetryAfter(
  headers: Record<string, string> | undefined,
  now: number = Date.now(),
): number | null {
  if (!headers) return null;
  const lower = Object.fromEntries(
    Object.entries(headers).map(([key, value]) => [key.toLowerCase(), value]),
  );

  const ms = lower["retry-after-ms"];
  if (ms !== undefined && Number.isFinite(Number(ms))) return Math.max(0, Math.ceil(Number(ms)));

  const retryAfter = lower["retry-after"];
  if (retryAfter !== undefined) {
    const seconds = Number(retryAfter);
    if (Number.isFinite(seconds)) return Math.max(0, Math.ceil(seconds * 1000));
    const date = Date.parse(retryAfter);
    if (Number.isFinite(date)) return Math.max(0, date - now);
  }

  for (const name of ["x-ratelimit-reset-requests", "x-ratelimit-reset-tokens"]) {
    const value = lower[name];
    if (value !== undefined) {
      const parsed = parseDurationToken(value);
      if (parsed !== null) return parsed;
    }
  }
  return null;
}

function isTimeout(error: unknown): boolean {
  if (!(error instanceof Error)) return false;
  return (
    error.name === "TimeoutError" ||
    error.name === "AbortError" ||
    /timed? ?out|ETIMEDOUT|UND_ERR_(HEADERS|BODY)_TIMEOUT/i.test(error.message)
  );
}

/** Roztřídí chybu volání providera na stav pro llm_calls a rozhodnutí routeru. */
export function classifyError(error: unknown, now: number = Date.now()): ClassifiedError {
  const root = RetryError.isInstance(error) ? error.lastError : error;

  if (APICallError.isInstance(root)) {
    const httpStatus = root.statusCode ?? null;
    const retryAfterMs = parseRetryAfter(root.responseHeaders, now);
    if (httpStatus === 429) {
      return {
        status: "rate_limited",
        httpStatus,
        retryAfterMs,
        disableRoute: false,
        message: shortMessage(root),
      };
    }
    if (httpStatus === 408 || httpStatus === 504) {
      return {
        status: "timeout",
        httpStatus,
        retryAfterMs,
        disableRoute: false,
        message: shortMessage(root),
      };
    }
    return {
      status: "http_error",
      httpStatus,
      retryAfterMs,
      // 401/403 = špatný klíč, 402 = klíč bez free tieru / vyčerpaný kredit → route do konce běhu vyřadit
      disableRoute: httpStatus === 401 || httpStatus === 402 || httpStatus === 403,
      message: shortMessage(root),
    };
  }

  if (isTimeout(root)) {
    return {
      status: "timeout",
      httpStatus: null,
      retryAfterMs: null,
      disableRoute: false,
      message: shortMessage(root),
    };
  }
  return {
    status: "http_error",
    httpStatus: null,
    retryAfterMs: null,
    disableRoute: false,
    message: shortMessage(root),
  };
}
