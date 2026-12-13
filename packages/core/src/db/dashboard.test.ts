import { describe, expect, it } from "vitest";
import type { DbClient } from "./client";
import { getOverview } from "./dashboard";

// Agregace přehledu nad podstrčeným klientem (bez DB).

function fakeDb(rows: unknown[]): DbClient {
  const chain = {
    select: () => chain,
    is: () => chain,
    order: () => chain,
    range: async () => ({ data: rows, error: null }),
  };
  return { from: () => chain } as unknown as DbClient;
}

describe("getOverview", () => {
  it("spočítá stavy, příliv po dnech, histogram a zdroje", async () => {
    const now = Date.parse("2026-12-14T12:00:00Z");
    const source = { slug: "webtrh", name: "Webtrh" };
    const data = await getOverview(
      fakeDb([
        {
          status: "new",
          fetched_at: "2026-12-14T08:00:00Z",
          triage_score: 90,
          final_score: null,
          source,
        },
        {
          status: "new",
          fetched_at: "2026-12-13T08:00:00Z",
          triage_score: 40,
          final_score: null,
          source,
        },
        {
          status: "won",
          fetched_at: "2026-11-01T08:00:00Z",
          triage_score: null,
          final_score: 100,
          source,
        },
        {
          status: "contacted",
          fetched_at: "2026-12-14T09:00:00Z",
          triage_score: null,
          final_score: null,
          source: null,
        },
      ]),
      { days: 3, strongThreshold: 85, now },
    );
    expect(data.statusCounts).toMatchObject({ new: 2, won: 1, contacted: 1, lost: 0 });
    expect(data.daily).toEqual([
      { day: "2026-12-12", count: 0 },
      { day: "2026-12-13", count: 1 },
      { day: "2026-12-14", count: 2 },
    ]);
    expect(data.scoreBins[18]).toBe(1);
    expect(data.scoreBins[19]).toBe(1);
    expect(data.scoreBins[8]).toBe(1);
    expect(data.unscored).toBe(1);
    expect(data.bySource[0]).toEqual({ slug: "webtrh", name: "Webtrh", count: 3, strong: 2 });
  });
});
