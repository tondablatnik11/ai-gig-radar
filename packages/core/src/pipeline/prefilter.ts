import type { ProfileData } from "../schemas/profile";
import { stripDiacritics } from "../text";

// ---------------------------------------------------------------------------------------
// Pre-filtr bez LLM: levně vyřadí, co nemá smysl posílat do modelu.
// ---------------------------------------------------------------------------------------

export const PREFILTER_CODES = [
  "duplicate",
  "locked",
  "empty_description",
  "too_old",
  "excluded_keyword",
] as const;
export type PrefilterCode = (typeof PREFILTER_CODES)[number];

export interface PrefilterInput {
  title: string;
  description: string;
  postedAt: string | null;
  duplicateOf: number | null;
  /** Portál popis zamkl (např. webtrh jen pro Premium) – není co hodnotit. */
  locked?: boolean;
}

export type PrefilterResult = { pass: true } | { pass: false; code: PrefilterCode; reason: string };

/** Minimální délka popisu, pod kterou nejde zakázku posoudit. */
export const MIN_DESCRIPTION_CHARS = 40;

const normalize = (value: string) =>
  ` ${stripDiacritics(value.toLowerCase())
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()} `;

/** Najde vylučovací slovo (bez diakritiky, jen celá slova / fráze). */
export function findExcludedKeyword(text: string, keywords: readonly string[]): string | null {
  const haystack = normalize(text);
  for (const keyword of keywords) {
    const needle = normalize(keyword);
    if (needle.trim() !== "" && haystack.includes(needle)) return keyword;
  }
  return null;
}

export function prefilterJob(
  job: PrefilterInput,
  profile: ProfileData,
  options: { maxAgeDays: number; now: number },
): PrefilterResult {
  if (job.duplicateOf !== null) {
    return { pass: false, code: "duplicate", reason: `Duplicita poptávky #${job.duplicateOf}` };
  }
  if (job.locked) {
    return {
      pass: false,
      code: "locked",
      reason: "Popis je jen pro Premium členy – radar ho stáhne po nastavení WEBTRH_COOKIE",
    };
  }
  if (job.description.trim().length < MIN_DESCRIPTION_CHARS) {
    return { pass: false, code: "empty_description", reason: "Prázdný nebo příliš krátký popis" };
  }
  if (job.postedAt !== null) {
    const ageDays = (options.now - Date.parse(job.postedAt)) / 86_400_000;
    if (ageDays > options.maxAgeDays) {
      return {
        pass: false,
        code: "too_old",
        reason: `Starší než ${options.maxAgeDays} dní (${Math.floor(ageDays)} dní)`,
      };
    }
  }
  const keyword = findExcludedKeyword(
    `${job.title}\n${job.description}`,
    profile.exclusions.keywords,
  );
  if (keyword !== null) {
    return { pass: false, code: "excluded_keyword", reason: `Vylučovací slovo: ${keyword}` };
  }
  return { pass: true };
}
