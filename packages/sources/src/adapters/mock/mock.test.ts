import { contentHash } from "@gig-radar/core/text";
import { createLogger } from "@gig-radar/core/logger";
import { describe, expect, it } from "vitest";
import { normalizeAll } from "../../normalize";
import { getAdapter } from "../../registry";
import { loadMockJobs, mockAdapter } from "./index";

const now = new Date("2026-12-13T12:00:00Z");
const logger = createLogger("test", { level: "silent" });

describe("mock adaptér", () => {
  it("obsahuje alespoň 20 poptávek v CZ i EN s unikátním ID", async () => {
    const items = await loadMockJobs();
    expect(items.length).toBeGreaterThanOrEqual(20);
    expect(new Set(items.map((item) => item.id)).size).toBe(items.length);
    const cs = items.filter((item) => item.language === "cs");
    const en = items.filter((item) => item.language === "en");
    expect(cs.length).toBeGreaterThanOrEqual(10);
    expect(en.length).toBeGreaterThanOrEqual(10);
    expect(
      cs.every((item) => item.budget.currency === null || item.budget.currency === "CZK"),
    ).toBe(true);
  });

  it("všechny položky projdou normalizací a validací", async () => {
    const result = await mockAdapter.fetch({
      source: { slug: "mock", config: {}, httpCache: {} },
      logger,
      now,
    });
    const outcome = normalizeAll(mockAdapter, result.items, now);
    expect(outcome.issues).toEqual([]);
    expect(outcome.jobs).toHaveLength(result.items.length);
  });

  it("datum zveřejnění počítá relativně k času běhu", async () => {
    const [first] = await loadMockJobs();
    if (!first) throw new Error("Mock data jsou prázdná");
    const job = mockAdapter.normalize(first, { now }) as { postedAt: string };
    const ageHours = (now.getTime() - new Date(job.postedAt).getTime()) / 3_600_000;
    expect(ageHours).toBeCloseTo(first.postedHoursAgo, 6);
  });

  it("obsahuje cross-post duplicitu (stejný obsah pod jiným ID)", async () => {
    const items = await loadMockJobs();
    const hashes = items.map((item) => contentHash(item.title, item.description));
    expect(new Set(hashes).size).toBe(items.length - 1);
  });

  it("je dostupný v registru podle typu zdroje", () => {
    expect(getAdapter("mock")).toBe(mockAdapter);
    expect(getAdapter("neexistuje")).toBeUndefined();
  });
});

describe("normalizeAll", () => {
  it("vadnou položku zapíše jako problém a ostatní zpracuje", async () => {
    const [good] = await loadMockJobs();
    if (!good) throw new Error("Mock data jsou prázdná");
    const broken = { ...good, id: "broken-1", budget: { ...good.budget, currency: "korun" } };
    const outcome = normalizeAll(mockAdapter, [good, broken], now);
    expect(outcome.jobs).toHaveLength(1);
    expect(outcome.issues).toHaveLength(1);
    expect(outcome.issues[0]?.externalId).toBe("broken-1");
    expect(outcome.issues[0]?.message).toContain("currency");
  });
});
