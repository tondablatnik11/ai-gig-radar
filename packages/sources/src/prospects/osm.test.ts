import { describe, expect, it } from "vitest";
import {
  buildBusinessQuery,
  buildDistrictListQuery,
  categorize,
  collectRegion,
  dedupeCandidates,
  parseDistricts,
  parseOverpass,
  queryOverpass,
} from "./osm";

// Sběr podniků z OpenStreetMap nad syntetickými odpověďmi Overpass (žádné skutečné kontakty).

const ctx = { regionCode: "CZ-41", district: "Cheb", chains: new Set(["lidl", "tesco"]) };

function element(overrides: Record<string, unknown>) {
  return { type: "node", id: 1, lat: 50.08, lon: 12.37, tags: { name: "Test" }, ...overrides };
}

describe("categorize", () => {
  it("rozřadí běžné typy podniků a ostatní vrátí jako null", () => {
    expect(categorize({ amenity: "restaurant" })).toBe("food");
    expect(categorize({ shop: "hairdresser" })).toBe("beauty");
    expect(categorize({ shop: "bakery" })).toBe("shop");
    expect(categorize({ shop: "car_repair" })).toBe("auto");
    expect(categorize({ tourism: "guest_house" })).toBe("accommodation");
    expect(categorize({ craft: "carpenter" })).toBe("crafts");
    expect(categorize({ amenity: "dentist" })).toBe("health");
    expect(categorize({ leisure: "fitness_centre" })).toBe("sport");
    expect(categorize({ office: "accountant" })).toBe("office");
    expect(categorize({ amenity: "bench" })).toBeNull();
    expect(categorize({ office: "government" })).toBeNull();
  });
});

describe("parseOverpass", () => {
  it("normalizuje web, sítě, adresu a polohu", () => {
    const [item] = parseOverpass(
      {
        elements: [
          element({
            type: "way",
            id: 77,
            lat: undefined,
            lon: undefined,
            center: { lat: 50.1, lon: 12.4 },
            tags: {
              name: "Pekárna Na Rohu",
              shop: "bakery",
              website: "www.priklad.cz",
              "contact:facebook": "https://www.facebook.com/pekarna.priklad",
              "contact:instagram": "pekarna_priklad",
              "addr:street": "Hlavní",
              "addr:housenumber": "12",
              "addr:city": "Cheb",
              phone: "+420 123 456 789",
            },
          }),
        ],
      },
      ctx,
    );
    expect(item).toMatchObject({
      osmType: "way",
      osmId: 77,
      name: "Pekárna Na Rohu",
      category: "shop",
      regionCode: "CZ-41",
      district: "Cheb",
      municipality: "Cheb",
      address: "Hlavní 12, Cheb",
      lat: 50.1,
      lon: 12.4,
      website: "https://www.priklad.cz/",
      phone: "+420 123 456 789",
      isChain: false,
    });
    expect(item?.socials).toEqual({
      facebook: "https://www.facebook.com/pekarna.priklad",
      instagram: "https://www.instagram.com/pekarna_priklad",
    });
  });

  it("odkaz na Facebook v poli website bere jako síť, ne jako web", () => {
    const [item] = parseOverpass(
      {
        elements: [
          element({
            tags: { name: "Bistro", amenity: "cafe", website: "https://facebook.com/bistro" },
          }),
        ],
      },
      ctx,
    );
    expect(item?.website).toBeNull();
    expect(item?.socials.facebook).toBe("https://facebook.com/bistro");
  });

  it("pozná řetězec podle značky i podle názvu a vynechá prvky bez názvu či typu", () => {
    const items = parseOverpass(
      {
        elements: [
          element({ id: 1, tags: { name: "Lidl", shop: "supermarket", brand: "Lidl" } }),
          element({ id: 2, tags: { name: "TESCO", shop: "supermarket" } }),
          element({ id: 3, tags: { shop: "bakery" } }),
          element({ id: 4, tags: { name: "Lavička", amenity: "bench" } }),
          element({ id: 5, tags: { name: "Řeznictví Novák", shop: "butcher" } }),
        ],
      },
      ctx,
    );
    expect(items.map((item) => [item.osmId, item.isChain])).toEqual([
      [1, true],
      [2, true],
      [5, false],
    ]);
  });

  it("ukládá jen normalizované http(s) odkazy bez přihlašovacích údajů", () => {
    const items = parseOverpass(
      {
        elements: [
          element({
            id: 1,
            tags: { name: "A", amenity: "cafe", website: ' https://facebook.com/a"onmouseover=x ' },
          }),
          element({
            id: 2,
            tags: { name: "B", amenity: "cafe", website: "https://user:heslo@priklad.cz/" },
          }),
          element({ id: 3, tags: { name: "C", amenity: "cafe", website: "javascript:alert(1)" } }),
        ],
      },
      ctx,
    );
    expect(items[0]?.socials.facebook).toBe("https://facebook.com/a%22onmouseover=x");
    expect(items[1]?.website).toBeNull();
    expect(items[2]?.website).toBeNull();
  });

  it("neplatný web zahodí", () => {
    const [item] = parseOverpass(
      { elements: [element({ tags: { name: "Krám", shop: "gift", website: "není" } })] },
      ctx,
    );
    expect(item?.website).toBeNull();
  });
});

describe("dedupeCandidates", () => {
  it("sloučí stejný podnik zakreslený jako bod i budova a ponechá záznam s webem", () => {
    const [base] = parseOverpass(
      { elements: [element({ id: 10, tags: { name: "Kavárna Sluníčko", amenity: "cafe" } })] },
      ctx,
    );
    const [withWeb] = parseOverpass(
      {
        elements: [
          element({
            type: "way",
            id: 11,
            lat: 50.0802,
            lon: 12.3701,
            tags: {
              name: "Kavárna Slunicko",
              amenity: "cafe",
              website: "https://slunicko.example",
            },
          }),
        ],
      },
      ctx,
    );
    const [far] = parseOverpass(
      {
        elements: [
          element({
            id: 12,
            lat: 50.2,
            lon: 12.5,
            tags: { name: "Kavárna Sluníčko", amenity: "cafe" },
          }),
        ],
      },
      ctx,
    );
    const result = dedupeCandidates([base!, withWeb!, far!, base!]);
    expect(result.map((item) => item.osmId)).toEqual([11, 12]);
  });
});

describe("parseDistricts", () => {
  it("vrátí obvody ORP bez předpony", () => {
    const districts = parseDistricts({
      elements: [
        { type: "relation", id: 5, tags: { name: "SO ORP Sokolov", admin_level: "6" } },
        { type: "relation", id: 3, tags: { name: "SO ORP Cheb", admin_level: "6" } },
      ],
    });
    expect(districts).toEqual([
      { id: "3", name: "Cheb" },
      { id: "5", name: "Sokolov" },
    ]);
  });
});

describe("dotazy", () => {
  it("staví dotaz na obvody kraje a na podniky v obvodu", () => {
    expect(buildDistrictListQuery("CZ-41")).toContain('area["ISO3166-2"="CZ-41"]');
    expect(buildDistrictListQuery("CZ-41")).toContain("admin_level=6");
    const query = buildBusinessQuery("123");
    expect(query).toContain("area(id:3600000123)");
    expect(query).toContain("out center tags");
  });
});

describe("queryOverpass", () => {
  const logger = { warn: () => undefined, info: () => undefined };

  it("při chybě prvního serveru zkusí další", async () => {
    const seen: string[] = [];
    const fetchFn = (async (url: string) => {
      seen.push(url);
      if (url.startsWith("https://a")) return new Response("Bad gateway", { status: 502 });
      return new Response(JSON.stringify({ elements: [] }), {
        headers: { "content-type": "application/json" },
      });
    }) as unknown as typeof fetch;
    const result = await queryOverpass("[out:json];", {
      fetch: fetchFn,
      endpoints: ["https://a.example/api", "https://b.example/api"],
      logger,
    });
    expect(result).toEqual({ elements: [] });
    expect(seen).toEqual(["https://a.example/api", "https://b.example/api"]);
  });

  it("po neúspěšném kole počká a zkusí servery znovu", async () => {
    let calls = 0;
    const pauses: number[] = [];
    const fetchFn = (async () => {
      calls += 1;
      return calls <= 2
        ? new Response("Bad gateway", { status: 502 })
        : new Response(JSON.stringify({ elements: [] }), { status: 200 });
    }) as unknown as typeof fetch;
    const result = await queryOverpass("[out:json];", {
      fetch: fetchFn,
      endpoints: ["https://a.example/api", "https://b.example/api"],
      logger,
      retryDelayMs: 1234,
      sleep: async (ms) => {
        pauses.push(ms);
      },
    });
    expect(result).toEqual({ elements: [] });
    expect(calls).toBe(3);
    expect(pauses).toEqual([1234]);
  });

  it("chybová stránka nebo runtime error se počítá jako selhání", async () => {
    const fetchFn = (async (url: string) =>
      url.startsWith("https://a")
        ? new Response("<html>runtime error</html>", { status: 200 })
        : new Response(JSON.stringify({ elements: [], remark: "runtime error: timeout" }), {
            status: 200,
          })) as unknown as typeof fetch;
    await expect(
      queryOverpass("[out:json];", {
        fetch: fetchFn,
        endpoints: ["https://a.example/api", "https://b.example/api"],
        logger,
        sleep: async () => undefined,
      }),
    ).rejects.toThrow("Overpass");
  });
});

describe("collectRegion", () => {
  const logger = { warn: () => undefined, info: () => undefined };

  it("zpracuje jen část obvodů a neúspěšný obvod nechá na příště", async () => {
    const query = async (text: string) => {
      if (text.includes("area(id:3600000002)"))
        throw new Error("Overpass: všechny servery selhaly");
      if (text.includes("area(id:3600000001)")) {
        return {
          elements: [element({ id: 99, tags: { name: "Truhlářství", craft: "carpenter" } })],
        };
      }
      throw new Error("nečekaný dotaz");
    };
    const result = await collectRegion(
      { code: "CZ-41", pendingDistricts: ["1|Cheb", "2|Sokolov", "3|Ostrov"] },
      { query, chains: new Set(), maxDistricts: 2, delayMs: 0, logger },
    );
    expect(result.items.map((item) => [item.osmId, item.district])).toEqual([[99, "Cheb"]]);
    expect(result.failed).toEqual(["Sokolov"]);
    expect(result.pendingDistricts).toEqual(["2|Sokolov", "3|Ostrov"]);
  });

  it("prázdný kurzor nejdřív načte seznam obvodů kraje", async () => {
    const query = async (text: string) => {
      if (text.includes("admin_level=6")) {
        return { elements: [{ type: "relation", id: 7, tags: { name: "SO ORP Aš" } }] };
      }
      return { elements: [] };
    };
    const result = await collectRegion(
      { code: "CZ-41", pendingDistricts: [] },
      { query, chains: new Set(), maxDistricts: 3, delayMs: 0, logger },
    );
    expect(result.districtsListed).toBe(1);
    expect(result.pendingDistricts).toEqual([]);
    expect(result.failed).toEqual([]);
  });
});
