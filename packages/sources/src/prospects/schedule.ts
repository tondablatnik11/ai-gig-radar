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

export interface AuditPlan {
  /** Podniky, u kterých web neznáme (audit „no_website“) */
  withoutWebsite: number[];
  /** Jedna doména = jeden audit, výsledek dostanou všechny podniky skupiny */
  groups: Array<{ domain: string; website: string; ids: number[] }>;
}

/** Rozdělí podniky k auditu: bez webu zvlášť, pobočky se stejnou doménou dohromady. */
export function planAudits(items: Array<{ id: number; website: string | null }>): AuditPlan {
  const withoutWebsite: number[] = [];
  const groups = new Map<string, { domain: string; website: string; ids: number[] }>();
  for (const item of items) {
    let domain: string | null = null;
    try {
      domain = item.website
        ? new URL(item.website).hostname.replace(/^www\./, "").toLowerCase()
        : null;
    } catch {
      domain = null;
    }
    if (!domain || !item.website) {
      withoutWebsite.push(item.id);
      continue;
    }
    const group = groups.get(domain);
    if (group) group.ids.push(item.id);
    else groups.set(domain, { domain, website: item.website, ids: [item.id] });
  }
  return { withoutWebsite, groups: [...groups.values()] };
}
