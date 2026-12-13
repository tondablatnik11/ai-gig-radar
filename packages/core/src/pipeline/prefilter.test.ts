import { describe, expect, it } from "vitest";
import { DEFAULT_PROFILE } from "../profile/default-profile";
import { findExcludedKeyword, prefilterJob } from "./prefilter";

const now = Date.parse("2026-12-13T12:00:00Z");
const longText =
  "Potřebuji napsat osm produktových popisků pro e-shop s čajem, každý zhruba 150 slov.";
const job = (patch: Partial<Parameters<typeof prefilterJob>[0]> = {}) => ({
  title: "Copywriting pro e-shop",
  description: longText,
  postedAt: "2026-12-12T10:00:00Z",
  duplicateOf: null,
  ...patch,
});
const opts = { maxAgeDays: 21, now };

describe("prefilterJob", () => {
  it("běžná poptávka projde", () => {
    expect(prefilterJob(job(), DEFAULT_PROFILE, opts)).toEqual({ pass: true });
  });
  it("duplicita se neanalyzuje", () => {
    expect(prefilterJob(job({ duplicateOf: 3 }), DEFAULT_PROFILE, opts)).toMatchObject({
      pass: false,
      code: "duplicate",
    });
  });
  it("zamčený popis (Premium) se neposílá do AI", () => {
    expect(prefilterJob(job({ locked: true }), DEFAULT_PROFILE, opts)).toMatchObject({
      pass: false,
      code: "locked",
    });
  });
  it("prázdný popis", () => {
    expect(
      prefilterJob(job({ description: "  viz příloha " }), DEFAULT_PROFILE, opts),
    ).toMatchObject({
      code: "empty_description",
    });
  });
  it("starší než limit, bez data se nefiltruje", () => {
    expect(
      prefilterJob(job({ postedAt: "2026-11-01T00:00:00Z" }), DEFAULT_PROFILE, opts),
    ).toMatchObject({
      code: "too_old",
    });
    expect(prefilterJob(job({ postedAt: null }), DEFAULT_PROFILE, opts).pass).toBe(true);
  });
  it("vylučovací slovo bez ohledu na diakritiku a velikost písmen", () => {
    expect(
      prefilterJob(job({ title: "TELEFONOVANI zákazníkům" }), DEFAULT_PROFILE, opts),
    ).toMatchObject({
      code: "excluded_keyword",
      reason: "Vylučovací slovo: telefonování",
    });
  });
});

describe("findExcludedKeyword", () => {
  it("hledá celá slova, ne podřetězce", () => {
    expect(findExcludedKeyword("Adulthood stories for kids", ["adult"])).toBeNull();
    expect(findExcludedKeyword("adult content writer", ["adult"])).toBe("adult");
  });
  it("fráze s pomlčkou odpovídá i zápisu s mezerou", () => {
    expect(findExcludedKeyword("Work on site in Prague", ["on-site"])).toBe("on-site");
  });
});
