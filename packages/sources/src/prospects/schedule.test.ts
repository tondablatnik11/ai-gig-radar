import { describe, expect, it } from "vitest";
import { isRegionDue, REGION_RECOLLECT_DAYS } from "./schedule";

const now = new Date("2026-12-14T12:00:00Z");
const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000).toISOString();

describe("isRegionDue", () => {
  it("kraj s nedokončeným sběrem je na řadě vždy", () => {
    expect(isRegionDue({ pendingDistricts: ["1|Aš"], lastCollectedAt: daysAgo(1) }, now)).toBe(
      true,
    );
  });

  it("nikdy nesebraný kraj je na řadě", () => {
    expect(isRegionDue({ pendingDistricts: [], lastCollectedAt: null }, now)).toBe(true);
  });

  it("dokončený kraj čeká 30 dní", () => {
    expect(REGION_RECOLLECT_DAYS).toBe(30);
    expect(isRegionDue({ pendingDistricts: [], lastCollectedAt: daysAgo(29) }, now)).toBe(false);
    expect(isRegionDue({ pendingDistricts: [], lastCollectedAt: daysAgo(31) }, now)).toBe(true);
  });
});
