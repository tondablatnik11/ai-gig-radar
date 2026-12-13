import type { z } from "zod";

/**
 * Tolerantní vytažení JSON objektu z odpovědi modelu: odstraní <think> bloky,
 * markdown ohrady a text okolo prvního {…} objektu. Vrací null, když JSON nenajde.
 */
export function extractJsonObject(text: string): unknown {
  const withoutThinking = text.replace(/<think>[\s\S]*?<\/think>/gi, " ");
  const fenced = /```(?:json)?\s*([\s\S]*?)```/i.exec(withoutThinking);
  const candidate = (fenced?.[1] ?? withoutThinking).trim();

  const direct = tryParse(candidate);
  if (direct !== undefined) return direct;

  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start === -1 || end <= start) return null;
  const sliced = tryParse(candidate.slice(start, end + 1));
  return sliced === undefined ? null : sliced;
}

function tryParse(value: string): unknown {
  try {
    return JSON.parse(value) as unknown;
  } catch {
    return undefined;
  }
}

/** Krátký popis chyb validace pro repair prompt a log (bez hodnot). */
export function describeIssues(error: z.ZodError, limit = 8): string {
  return error.issues
    .slice(0, limit)
    .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
    .join("; ");
}

export type ParseResult<T> = { ok: true; value: T } | { ok: false; issues: string };

/** Vytáhne JSON z textu a ověří ho schématem. */
export function parseModelOutput<T>(
  text: string,
  schema: z.ZodType<T>,
  normalize?: (raw: unknown) => unknown,
): ParseResult<T> {
  const json = extractJsonObject(text);
  if (json === null) return { ok: false, issues: "odpověď neobsahuje JSON objekt" };
  const parsed = schema.safeParse(normalize ? normalize(json) : json);
  return parsed.success
    ? { ok: true, value: parsed.data }
    : { ok: false, issues: describeIssues(parsed.error) };
}
