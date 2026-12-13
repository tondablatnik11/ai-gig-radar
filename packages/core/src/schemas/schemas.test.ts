import { describe, expect, it } from "vitest";
import { DEFAULT_PROFILE } from "../profile";
import { NormalizedJobSchema } from "./job";
import { ProfileDataSchema } from "./profile";

const validJob = {
  externalId: "abc-1",
  url: "https://example.com/jobs/1",
  title: "Překlad webu",
  description: "Potřebuji přeložit web do angličtiny.",
  budgetMin: 3000,
  budgetMax: 5000,
  currency: "CZK",
  budgetType: "fixed",
  language: "cs",
  postedAt: "2026-12-13T10:00:00+01:00",
  bidsCount: 3,
  raw: {},
} as const;

describe("ProfileDataSchema", () => {
  it("výchozí profil je validní", () => {
    expect(ProfileDataSchema.safeParse(DEFAULT_PROFILE).success).toBe(true);
  });

  it("odmítne cílovou sazbu nižší než minimální", () => {
    const broken = {
      ...DEFAULT_PROFILE,
      economics: { ...DEFAULT_PROFILE.economics, targetHourlyRateCzk: 100 },
    };
    expect(ProfileDataSchema.safeParse(broken).success).toBe(false);
  });
});

describe("NormalizedJobSchema", () => {
  it("přijme validní poptávku", () => {
    expect(NormalizedJobSchema.safeParse(validJob).success).toBe(true);
  });

  it("odmítne rozpočet bez měny", () => {
    expect(NormalizedJobSchema.safeParse({ ...validJob, currency: null }).success).toBe(false);
  });

  it("odmítne budgetMax < budgetMin", () => {
    expect(
      NormalizedJobSchema.safeParse({ ...validJob, budgetMin: 5000, budgetMax: 1000 }).success,
    ).toBe(false);
  });

  it("přijme poptávku bez rozpočtu i bez měny", () => {
    const job = { ...validJob, budgetMin: null, budgetMax: null, currency: null };
    expect(NormalizedJobSchema.safeParse(job).success).toBe(true);
  });

  it("odmítne neplatnou URL a datum bez časové zóny", () => {
    expect(NormalizedJobSchema.safeParse({ ...validJob, url: "not a url" }).success).toBe(false);
    expect(
      NormalizedJobSchema.safeParse({ ...validJob, postedAt: "2026-12-13 10:00" }).success,
    ).toBe(false);
  });
});
