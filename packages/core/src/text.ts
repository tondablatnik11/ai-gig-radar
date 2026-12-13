import { createHash } from "node:crypto";

/** Odstraní diakritiku (č → c, ř → r, é → e …). */
export function stripDiacritics(input: string): string {
  return input.normalize("NFD").replace(/\p{M}+/gu, "");
}

/**
 * Normalizace textu pro detekci stejné poptávky na více portálech:
 * malá písmena, bez diakritiky, bez URL a interpunkce, sjednocené mezery.
 */
export function normalizeForHash(text: string): string {
  return stripDiacritics(text.toLowerCase())
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

/** Hash obsahu poptávky (titulek + popis) – SHA-256 z normalizovaného textu. */
export function contentHash(title: string, description: string): string {
  const normalized = `${normalizeForHash(title)}\n${normalizeForHash(description)}`;
  return createHash("sha256").update(normalized, "utf8").digest("hex");
}

/** Normalizace dotazu pro fulltext (DB index je bez diakritiky). */
export function normalizeSearchQuery(query: string): string {
  return stripDiacritics(query).replace(/\s+/g, " ").trim();
}
