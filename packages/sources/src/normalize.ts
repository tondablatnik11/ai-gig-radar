import { NormalizedJobSchema, type NormalizedJob } from "@gig-radar/core/schemas";
import type { SourceAdapter } from "./types";

export interface NormalizeIssue {
  index: number;
  externalId?: string;
  message: string;
}

export interface NormalizeOutcome {
  jobs: NormalizedJob[];
  issues: NormalizeIssue[];
}

function guessExternalId(raw: unknown): string | undefined {
  if (raw && typeof raw === "object" && "id" in raw) {
    const id = (raw as { id: unknown }).id;
    if (typeof id === "string" || typeof id === "number") return String(id);
  }
  return undefined;
}

/**
 * Normalizuje a zvaliduje všechny položky. Vadná položka neshodí celý zdroj –
 * zapíše se jako problém a pokračuje se dál.
 */
export function normalizeAll<Raw>(
  adapter: SourceAdapter<Raw>,
  items: readonly Raw[],
  now: Date,
): NormalizeOutcome {
  const outcome: NormalizeOutcome = { jobs: [], issues: [] };
  items.forEach((raw, index) => {
    const externalId = guessExternalId(raw);
    try {
      const parsed = NormalizedJobSchema.safeParse(adapter.normalize(raw, { now }));
      if (parsed.success) {
        outcome.jobs.push(parsed.data);
      } else {
        const message = parsed.error.issues
          .map((issue) => `${issue.path.join(".") || "(root)"}: ${issue.message}`)
          .join("; ");
        outcome.issues.push({ index, ...(externalId ? { externalId } : {}), message });
      }
    } catch (error) {
      outcome.issues.push({
        index,
        ...(externalId ? { externalId } : {}),
        message: error instanceof Error ? error.message : String(error),
      });
    }
  });
  return outcome;
}
