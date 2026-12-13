/**
 * Bezpečná cílová cesta po přihlášení: jen relativní cesta v rámci aplikace.
 * Brání open-redirectu typu `?next=//evil.example` nebo `?next=https://evil.example`.
 */
export function safeRedirectPath(value: string | null | undefined, fallback = "/jobs"): string {
  if (!value) return fallback;
  if (!value.startsWith("/") || value.startsWith("//")) return fallback;
  // Zpětné lomítko prohlížeče normalizují na "/" (/\evil.example → //evil.example)
  if (value.includes("\\")) return fallback;
  // Řídicí znaky (CR/LF, TAB …) nemají v cestě co dělat
  for (const char of value) {
    const code = char.charCodeAt(0);
    if (code < 0x20 || code === 0x7f) return fallback;
  }
  return value;
}

/** Odkaz na originální poptávku – jen http(s), jinak null (žádné javascript: apod.). */
export function safeExternalUrl(value: string | null | undefined): string | null {
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}
