/** Plánování Hledání klientů: kdy je kraj na řadě se sběrem. */

/** Po kolika dnech se dokončený kraj sbírá znovu (nové a zaniklé podniky). */
export const REGION_RECOLLECT_DAYS = 30;

export function isRegionDue(
  region: { pendingDistricts: string[]; lastCollectedAt: string | null },
  now: Date,
): boolean {
  if (region.pendingDistricts.length > 0) return true;
  if (!region.lastCollectedAt) return true;
  const age = now.getTime() - new Date(region.lastCollectedAt).getTime();
  return age >= REGION_RECOLLECT_DAYS * 86_400_000;
}
