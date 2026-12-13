// Pomocné funkce pro převod HTML na čistý text (bez závislosti na DOM knihovně).

const NAMED_ENTITIES: Record<string, string> = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
  ndash: "–",
  mdash: "—",
  hellip: "…",
  rsquo: "’",
  lsquo: "‘",
  rdquo: "”",
  ldquo: "„",
  bdquo: "„",
  euro: "€",
  times: "×",
  rsaquo: "›",
  lsaquo: "‹",
  laquo: "«",
  raquo: "»",
  copy: "©",
};

export function decodeEntities(text: string): string {
  return text.replace(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (match, entity: string) => {
    if (entity[0] === "#") {
      const code =
        entity[1]?.toLowerCase() === "x"
          ? parseInt(entity.slice(2), 16)
          : parseInt(entity.slice(1), 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : match;
    }
    return NAMED_ENTITIES[entity.toLowerCase()] ?? match;
  });
}

/** HTML → text: bloky a <br> na nové řádky, bez skriptů a stylů, sloučené mezery. */
export function htmlToText(html: string): string {
  const withoutCode = html
    .replace(/<(script|style|noscript|template|svg)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ");
  const withBreaks = withoutCode
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/(p|div|li|h[1-6]|tr|section|article|ul|ol)>/gi, "\n")
    .replace(/<li[^>]*>/gi, "• ")
    .replace(/<div class="padding-[^"]*"><\/div>/gi, "\n");
  const text = decodeEntities(withBreaks.replace(/<[^>]+>/g, " "));
  return text
    .split("\n")
    .map((line) => line.replace(/[ \t\u00a0]+/g, " ").trim())
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Text prvního elementu odpovídajícího otevíracímu tagu (bez vnořených stejných tagů). */
export function innerOf(html: string, openTagPattern: RegExp, closeTag: string): string | null {
  const open = openTagPattern.exec(html);
  if (!open) return null;
  const start = open.index + open[0].length;
  const end = html.indexOf(closeTag, start);
  return end < 0 ? null : html.slice(start, end);
}
