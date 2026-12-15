import { describe, expect, it } from "vitest";
import type { DbClient } from "./client";
import {
  getRegionStats,
  listBusinessesForAudit,
  listAuditsForAi,
  requeueProspect,
  saveAudit,
  saveProspectAnalysis,
  upsertBusinesses,
  type BusinessCandidate,
} from "./prospects";

// DB vrstva podniků nad podstrčeným klientem, který zaznamenává volání.

interface Call {
  table: string;
  method: string;
  args: unknown[];
}

/** Klient, jehož dotaz vrací `results[table]` (nebo funkci podle zaznamenaných volání). */
function recordingDb(results: Record<string, unknown[] | ((calls: Call[]) => unknown[])>) {
  const calls: Call[] = [];
  const db = {
    from(table: string) {
      const own: Call[] = [];
      const chain: Record<string, unknown> = {};
      const methods = [
        "select",
        "upsert",
        "insert",
        "update",
        "eq",
        "neq",
        "in",
        "or",
        "is",
        "lte",
        "gte",
        "order",
        "limit",
        "range",
        "maybeSingle",
        "single",
      ];
      for (const method of methods) {
        chain[method] = (...args: unknown[]) => {
          const call = { table, method, args };
          calls.push(call);
          own.push(call);
          return chain;
        };
      }
      chain.then = (resolve: (value: unknown) => unknown) => {
        const source = results[table] ?? [];
        const rows = typeof source === "function" ? source(own) : source;
        const single = own.some(
          (call) => call.method === "single" || call.method === "maybeSingle",
        );
        const data = single ? (rows[0] ?? null) : rows;
        return Promise.resolve(resolve({ data, error: null }));
      };
      return chain;
    },
  };
  return { db: db as unknown as DbClient, calls };
}

function candidate(overrides: Partial<BusinessCandidate> = {}): BusinessCandidate {
  return {
    osmType: "node",
    osmId: 1,
    name: "Kavárna U Mostu",
    category: "food",
    regionCode: "CZ-41",
    district: "Karlovy Vary",
    municipality: "Karlovy Vary",
    address: null,
    lat: 50.23,
    lon: 12.87,
    website: "https://kavarna.example/",
    socials: {},
    phone: null,
    email: null,
    isChain: false,
    ...overrides,
  };
}

describe("upsertBusinesses", () => {
  it("upsertuje podle OSM identity a nepřepisuje stav ani poznámky", async () => {
    const { db, calls } = recordingDb({
      businesses: [
        { created_at: "2026-12-14T10:00:00Z", updated_at: "2026-12-14T10:00:00Z" },
        { created_at: "2026-12-01T10:00:00Z", updated_at: "2026-12-14T10:00:00Z" },
      ],
    });
    const result = await upsertBusinesses(db, [candidate(), candidate({ osmId: 2 })]);

    const upsert = calls.find((call) => call.method === "upsert");
    expect(upsert?.args[1]).toMatchObject({ onConflict: "osm_type,osm_id" });
    const rows = upsert?.args[0] as Array<Record<string, unknown>>;
    expect(rows).toHaveLength(2);
    expect(rows[0]).not.toHaveProperty("status");
    expect(rows[0]).not.toHaveProperty("notes");
    expect(rows[0]).not.toHaveProperty("google_place_id");
    expect(rows[0]).toMatchObject({ osm_type: "node", osm_id: 1, website_source: "osm" });
    expect(result).toEqual({ inserted: 1, updated: 1 });
  });

  it("prázdný seznam nevolá databázi", async () => {
    const { db, calls } = recordingDb({});
    expect(await upsertBusinesses(db, [])).toEqual({ inserted: 0, updated: 0 });
    expect(calls).toHaveLength(0);
  });
});

describe("listBusinessesForAudit", () => {
  it("bere jen zapnuté kraje podle priority a vynechá řetězce", async () => {
    const { db, calls } = recordingDb({
      prospect_regions: [
        { code: "CZ-41", priority: 1 },
        { code: "CZ-32", priority: 2 },
      ],
      businesses: (own) => {
        const region = own.find((call) => call.method === "eq" && call.args[0] === "region_code");
        return region?.args[1] === "CZ-41" ? [{ id: 1 }, { id: 2 }] : [{ id: 3 }, { id: 4 }];
      },
    });
    const rows = await listBusinessesForAudit(db, {
      limit: 3,
      now: new Date("2026-12-14T12:00:00Z"),
    });

    expect(rows.map((row) => row.id)).toEqual([1, 2, 3]);
    const chainFilters = calls.filter(
      (call) => call.table === "businesses" && call.method === "eq" && call.args[0] === "is_chain",
    );
    expect(chainFilters.length).toBeGreaterThan(0);
    expect(chainFilters.every((call) => call.args[1] === false)).toBe(true);
    const enabled = calls.find((call) => call.table === "prospect_regions" && call.method === "eq");
    expect(enabled?.args).toEqual(["enabled", true]);
  });
});

describe("getRegionStats", () => {
  it("převede řádky pohledu na čísla podle kódu kraje", async () => {
    const { db } = recordingDb({
      prospect_region_stats: [
        { region_code: "CZ-41", collected: 120, audited: 30, leads: 4, contacted: 1 },
      ],
    });
    const stats = await getRegionStats(db);
    expect(stats.get("CZ-41")).toEqual({ collected: 120, audited: 30, leads: 4, contacted: 1 });
    expect(stats.get("CZ-32")).toBeUndefined();
  });
});

describe("saveAudit", () => {
  const now = new Date("2026-12-14T12:00:00Z");

  it("uloží audit, posune další audit o 90 dní a stav změní jen u nevyřízených", async () => {
    const { db, calls } = recordingDb({ business_audits: [{ id: 501 }] });
    const id = await saveAudit(
      db,
      7,
      {
        kind: "website",
        checks: [{ id: "viewport", status: "fail", value: null }],
        pagespeed: null,
        excerpt: "Vítejte",
      },
      now,
    );
    expect(id).toBe(501);

    const insert = calls.find(
      (call) => call.table === "business_audits" && call.method === "insert",
    );
    expect(insert?.args[0]).toMatchObject({ business_id: 7, kind: "website", excerpt: "Vítejte" });

    const updates = calls.filter((call) => call.table === "businesses" && call.method === "update");
    const dates = updates.find((call) => "next_audit_at" in (call.args[0] as object));
    expect(dates?.args[0]).toEqual({
      next_audit_at: "2027-03-14T12:00:00.000Z",
      last_audit_at: "2026-12-14T12:00:00.000Z",
    });
    const status = updates.find((call) => "status" in (call.args[0] as object));
    expect(status?.args[0]).toEqual({ status: "audited" });
    const guard = calls.find(
      (call) => call.table === "businesses" && call.method === "in" && call.args[0] === "status",
    );
    expect(guard?.args[1]).toEqual(["new", "audited", "lead"]);
  });
});

describe("requeueProspect", () => {
  it("nastaví další audit na teď", async () => {
    const { db, calls } = recordingDb({});
    await requeueProspect(db, 9, new Date("2026-12-14T12:00:00Z"));
    const update = calls.find((call) => call.method === "update");
    expect(update?.args[0]).toEqual({ next_audit_at: "2026-12-14T12:00:00.000Z" });
  });
});

describe("saveProspectAnalysis", () => {
  const result = (score: number) => ({
    opportunity_score: score,
    findings: [{ check_id: "viewport", text: "Web není pro mobil." }],
    improvements: [],
    offer: { package_ids: [], price_min_czk: null, price_max_czk: null, note: "" },
    message: { subject: "Web", body: "Dobrý den" },
    call_script: ["a", "b", "c"],
    verdict: score >= 70 ? "strong" : "maybe",
    injection_detected: false,
    dropped_findings: 0,
  });
  const meta = { model: "m", route: "r", promptVersion: "prospect@1.0.0+abcd1234" };

  it("skóre 72 udělá z podniku lead a zapíše hlavní zjištění", async () => {
    const { db, calls } = recordingDb({ business_audits: [{ business_id: 7 }] });
    await saveProspectAnalysis(db, 501, result(72), meta);
    const updates = calls.filter((call) => call.method === "update");
    expect(updates[0]?.table).toBe("business_audits");
    expect(updates[0]?.args[0]).toMatchObject({ opportunity_score: 72, model: "m" });
    expect(
      updates.find(
        (call) => call.table === "businesses" && "top_finding" in (call.args[0] as object),
      )?.args[0],
    ).toEqual({
      opportunity_score: 72,
      top_finding: "Web není pro mobil.",
    });
    expect(updates.some((call) => (call.args[0] as { status?: string }).status === "lead")).toBe(
      true,
    );
  });

  it("skóre 50 stav nemění", async () => {
    const { db, calls } = recordingDb({ business_audits: [{ business_id: 7 }] });
    await saveProspectAnalysis(db, 501, result(50), meta);
    expect(calls.some((call) => (call.args[0] as { status?: string } | undefined)?.status)).toBe(
      false,
    );
  });
});

describe("listAuditsForAi", () => {
  it("vezme poslední audit podniku a z každé domény jen první", async () => {
    const row = (id: number, businessId: number, website: string | null) => ({
      id,
      business_id: businessId,
      kind: website ? "website" : "no_website",
      checks: [],
      pagespeed: null,
      excerpt: null,
      business: {
        id: businessId,
        name: `Podnik ${businessId}`,
        category: "shop",
        municipality: "Cheb",
        website,
      },
    });
    const { db } = recordingDb({
      business_audits: [
        row(10, 1, "https://www.kram.example/"),
        row(9, 1, "https://www.kram.example/"),
        row(8, 2, "https://kram.example/pobocka"),
        row(7, 3, null),
        row(6, 4, "https://jiny.example/"),
      ],
    });
    const items = await listAuditsForAi(db, 10);
    expect(items.map((item) => item.auditId)).toEqual([10, 7, 6]);
    expect((await listAuditsForAi(db, 2)).length).toBe(2);
  });
});
