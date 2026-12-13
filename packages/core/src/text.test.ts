import { describe, expect, it } from "vitest";
import { contentHash, normalizeForHash, normalizeSearchQuery, stripDiacritics } from "./text";

describe("stripDiacritics", () => {
  it("odstraní českou diakritiku", () => {
    expect(stripDiacritics("Příliš žluťoučký kůň úpěl ďábelské ódy")).toBe(
      "Prilis zlutoucky kun upel dabelske ody",
    );
  });
});

describe("normalizeForHash", () => {
  it("sjednotí velikost písmen, interpunkci, URL a mezery", () => {
    expect(normalizeForHash("  Hledám  COPYWRITERA!!! Viz https://example.com/x?a=1  ")).toBe(
      "hledam copywritera viz",
    );
  });
});

describe("contentHash", () => {
  it("je stejný pro text lišící se jen formátem (cross-post)", () => {
    const a = contentHash("Překlad webu do angličtiny", "Potřebuji přeložit 10 stran.");
    const b = contentHash("PREKLAD webu do anglictiny", "Potrebuji  prelozit 10 stran");
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
  });

  it("liší se pro jiný obsah", () => {
    expect(contentHash("Logo", "pro kavárnu")).not.toBe(contentHash("Logo", "pro pekárnu"));
  });

  it("rozlišuje titulek a popis (nejde jen o spojený text)", () => {
    expect(contentHash("a b", "c")).not.toBe(contentHash("a", "b c"));
  });
});

describe("normalizeSearchQuery", () => {
  it("odstraní diakritiku a zbytečné mezery", () => {
    expect(normalizeSearchQuery("  překlad   článků ")).toBe("preklad clanku");
  });
});
