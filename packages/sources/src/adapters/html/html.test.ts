import { createLogger } from "@gig-radar/core/logger";
import { describe, expect, it } from "vitest";
import { NormalizedJobSchema } from "@gig-radar/core/schemas";
import {
  isAllowedByRobots,
  parseRobots,
  PoliteHttpClient,
  RobotsDisallowedError,
} from "../../http";
import { createHtmlAdapter } from "./index";
import {
  parseRelativeCzech,
  parseWebtrhBudget,
  parseWebtrhDetail,
  parseWebtrhListing,
} from "./webtrh";

// Syntetické fixtures se strukturou webtrh.cz (ne kopie reálných poptávek – repo je veřejné).
const box = (
  slug: string,
  title: string,
  budget: string,
  category: string | null,
  created: string,
) => `
<div class="inquiry-box unread "> <a href="https://webtrh.cz/poptavka/${slug}/">
  <div class="title"> <span> ${title} </span> <span class="hint-wrapper"><span class="hint"><span class="text"> Redakční&nbsp;poptávka </span></span></span> </div>
  <div class="meta"> <div> Rozpočet: <b>${budget}</b> </div>${category ? ` <div> Kategorie: <b>${category}</b> </div>` : ""} </div>
</a> <div class="created"> ${created} </div> </div>`;

const LISTING = `<html><body><section class="listing"><div class="box">
${box("preklad-katalogu-do-anglictiny", "Překlad katalogu do angličtiny &ndash; 20 stran", "10 - 25 tisíc Kč", "Překlady", "před 3 hod")}
${box("logo-pro-kavarnu", "Logo pro kavárnu", "do 2 tisíc Kč", null, "před 2 dny")}
${box("preklad-katalogu-do-anglictiny", "Duplicitní odkaz", "10 - 25 tisíc Kč", null, "před 3 hod")}
</div></section></body></html>`;

const DETAIL = `<html><head><script type="application/ld+json">{"@graph":[{"@type":"WebPage","datePublished":"2026-12-12T09:30:00+00:00"}]}</script></head>
<body><h1> Překlad katalogu do angličtiny &ndash; 20 stran </h1>
<a href="https://webtrh.cz/uzivatel/reagovat/?pid=900123" class="button green big fullwidth"><span> Reagovat </span></a>
<div class="value"> konec <b>12. 1. 2027</b> <b>v 10:00:00</b> </div>
<div class="value"> <b>7</b> zájemců </div>
<div class="fields">
 <div class="field"> <div class="label"> Podkategorie </div> <div class="value"> <a href="#">Překlady</a> | <a href="#">Angličtina</a> </div> </div>
 <div class="field"> <div class="label"> Rozpočet </div> <div class="value"> 10 - 25 tisíc Kč </div> </div>
</div>
<article> Dobrý den,<div class="padding-5-0"></div>potřebujeme přeložit produktový katalog (20 stran) do angličtiny.<br>Termín 14 dní. <script>alert(1)</script></article>
</body></html>`;

describe("robots.txt", () => {
  it("Disallow: / zakáže vše, Allow s delší cestou vyhraje", () => {
    const reddit = parseRobots("User-agent: *\nDisallow: /");
    expect(isAllowedByRobots(reddit, "/r/forhire/new/.rss")).toBe(false);
    const wp = parseRobots("User-agent: *\nDisallow: /wp-admin/\nAllow: /wp-admin/admin-ajax.php");
    expect(isAllowedByRobots(wp, "/poptavky/")).toBe(true);
    expect(isAllowedByRobots(wp, "/wp-admin/edit.php")).toBe(false);
    expect(isAllowedByRobots(wp, "/wp-admin/admin-ajax.php")).toBe(true);
  });

  it("crawl-delay, zástupné znaky a skupina pro náš UA", () => {
    const rules = parseRobots(
      "User-agent: *\nDisallow: /cs/\nDisallow: /en/jobs/*/post-offer/\ncrawl-delay: 10\n\nUser-agent: AI-Gig-Radar\nDisallow: /private/",
    );
    expect(rules.rules).toEqual([{ allow: false, path: "/private/" }]);
    const generic = parseRobots(
      "User-agent: *\nDisallow: /cs/\nDisallow: /en/jobs/*/post-offer/\ncrawl-delay: 10",
      "other-bot",
    );
    expect(generic.crawlDelayMs).toBe(10_000);
    expect(isAllowedByRobots(generic, "/en/jobs/123/post-offer/")).toBe(false);
    expect(isAllowedByRobots(generic, "/en/jobs/")).toBe(true);
  });
});

describe("PoliteHttpClient", () => {
  const responses = (map: Record<string, Array<() => Response>>) => {
    const calls: Array<{ url: string; headers: Record<string, string> }> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      calls.push({ url, headers: (init?.headers ?? {}) as Record<string, string> });
      const queue = map[url];
      const next = queue?.shift();
      if (!next) throw new Error(`Nečekaný požadavek ${url}`);
      return next();
    }) as typeof fetch;
    return { fetchImpl, calls };
  };

  it("odmítne URL zakázanou v robots.txt a neodešle na ni požadavek", async () => {
    const { fetchImpl, calls } = responses({
      "https://x.test/robots.txt": [() => new Response("User-agent: *\nDisallow: /")],
    });
    const client = new PoliteHttpClient({ fetchImpl, sleep: async () => {} });
    await expect(client.get("https://x.test/feed")).rejects.toBeInstanceOf(RobotsDisallowedError);
    expect(calls.map((call) => call.url)).toEqual(["https://x.test/robots.txt"]);
  });

  it("podmíněný požadavek, 304, opakování po 429 a odstup podle crawl-delay", async () => {
    const waits: number[] = [];
    let now = 0;
    const { fetchImpl, calls } = responses({
      "https://x.test/robots.txt": [() => new Response("User-agent: *\nCrawl-delay: 5")],
      "https://x.test/list": [
        () => new Response(null, { status: 304 }),
        () => new Response("", { status: 429, headers: { "retry-after": "2" } }),
        () => new Response("ok", { headers: { etag: '"v2"' } }),
      ],
    });
    const client = new PoliteHttpClient({
      fetchImpl,
      minDelayMs: 1000,
      now: () => now,
      sleep: async (ms) => {
        waits.push(ms);
        now += ms;
      },
    });
    const first = await client.get("https://x.test/list", { etag: '"v1"' });
    expect(first.notModified).toBe(true);
    expect(calls[1]?.headers["if-none-match"]).toBe('"v1"');
    expect(calls[1]?.headers["user-agent"]).toMatch(/AI-Gig-Radar/);
    const second = await client.get("https://x.test/list");
    expect(second).toMatchObject({ status: 200, text: "ok", etag: '"v2"' });
    expect(waits).toContain(2000); // Retry-After
    expect(waits.filter((ms) => ms === 5000).length).toBeGreaterThanOrEqual(1); // crawl-delay
  });

  it("403 se neobchází – zdroj selže", async () => {
    const { fetchImpl } = responses({
      "https://x.test/robots.txt": [() => new Response("", { status: 404 })],
      "https://x.test/list": [() => new Response("", { status: 403 })],
    });
    const client = new PoliteHttpClient({ fetchImpl, sleep: async () => {} });
    await expect(client.get("https://x.test/list")).rejects.toThrow("HTTP 403");
  });
});

describe("webtrh parser", () => {
  it("výpis: položky bez duplicit, entity, rozpočet, kategorie, stáří", () => {
    const items = parseWebtrhListing(LISTING);
    expect(items).toHaveLength(2);
    expect(items[0]).toEqual({
      slug: "preklad-katalogu-do-anglictiny",
      url: "https://webtrh.cz/poptavka/preklad-katalogu-do-anglictiny/",
      title: "Překlad katalogu do angličtiny – 20 stran",
      budgetText: "10 - 25 tisíc Kč",
      category: "Překlady",
      createdText: "před 3 hod",
    });
    expect(items[1]?.category).toBeNull();
  });

  it("detail: popis bez skriptů, datum, zájemci, pid, podkategorie", () => {
    const detail = parseWebtrhDetail(DETAIL);
    expect(detail).toMatchObject({
      title: "Překlad katalogu do angličtiny – 20 stran",
      postedAt: "2026-12-12T09:30:00.000Z",
      budgetText: "10 - 25 tisíc Kč",
      subcategories: ["Překlady", "Angličtina"],
      deadline: "12. 1. 2027",
      interested: 7,
      postId: "900123",
    });
    expect(detail.description).toBe(
      "Dobrý den,\npotřebujeme přeložit produktový katalog (20 stran) do angličtiny.\nTermín 14 dní.",
    );
  });

  it("rozpočty", () => {
    expect(parseWebtrhBudget("25 - 50 tisíc Kč")).toEqual({
      min: 25000,
      max: 50000,
      currency: "CZK",
      type: "fixed",
    });
    expect(parseWebtrhBudget("do 2 tisíc Kč")).toEqual({
      min: null,
      max: 2000,
      currency: "CZK",
      type: "fixed",
    });
    expect(parseWebtrhBudget("nad 200 tisíc Kč")).toEqual({
      min: 200000,
      max: null,
      currency: "CZK",
      type: "fixed",
    });
    expect(parseWebtrhBudget("500 Kč/hod")).toEqual({
      min: 500,
      max: 500,
      currency: "CZK",
      type: "hourly",
    });
    expect(parseWebtrhBudget("Dohodou").type).toBe("unknown");
    expect(parseWebtrhBudget(null).type).toBe("unknown");
  });

  it("relativní čas", () => {
    const now = new Date("2026-12-13T12:00:00Z");
    expect(parseRelativeCzech("před 3 hod", now)).toBe("2026-12-13T09:00:00.000Z");
    expect(parseRelativeCzech("před 2 dny", now)).toBe("2026-12-11T12:00:00.000Z");
    expect(parseRelativeCzech("včera", now)).toBeNull();
  });
});

describe("HTML adaptér (webtrh)", () => {
  const logger = createLogger("test", { level: "silent" });
  const fakeClient = (pages: Record<string, string>, requested: string[]) => () => ({
    get: async (url: string) => {
      requested.push(url);
      const text = pages[url];
      if (text === undefined) throw new Error(`HTTP 404 pro ${url}`);
      return { status: 200, url, text, etag: '"e1"', lastModified: null, notModified: false };
    },
  });

  it("stáhne detail jen u nových poptávek a výsledek projde NormalizedJobSchema", async () => {
    const requested: string[] = [];
    const adapter = createHtmlAdapter({
      createClient: fakeClient(
        {
          "https://webtrh.cz/poptavky/": LISTING,
          "https://webtrh.cz/poptavka/preklad-katalogu-do-anglictiny/": DETAIL,
        },
        requested,
      ),
    });
    const now = new Date("2026-12-13T12:00:00Z");
    const result = await adapter.fetch({
      source: {
        slug: "webtrh",
        config: { parser: "webtrh" },
        httpCache: { seen: ["logo-pro-kavarnu"] },
      },
      logger,
      now,
    });
    expect(requested).toEqual([
      "https://webtrh.cz/poptavky/",
      "https://webtrh.cz/poptavka/preklad-katalogu-do-anglictiny/",
    ]);
    expect(result.httpCache?.seen).toEqual(["preklad-katalogu-do-anglictiny", "logo-pro-kavarnu"]);
    const job = NormalizedJobSchema.parse(adapter.normalize(result.items[0]!, { now }));
    expect(job).toMatchObject({
      externalId: "webtrh-900123",
      budgetMin: 10000,
      budgetMax: 25000,
      currency: "CZK",
      budgetType: "fixed",
      language: "cs",
      postedAt: "2026-12-12T09:30:00.000Z",
      bidsCount: 7,
    });
  });

  it("selhaný detail se neoznačí jako viděný; prázdný výpis je chyba", async () => {
    const requested: string[] = [];
    const adapter = createHtmlAdapter({
      createClient: fakeClient({ "https://webtrh.cz/poptavky/": LISTING }, requested),
    });
    const ctx = {
      source: { slug: "webtrh", config: { parser: "webtrh" }, httpCache: {} },
      logger,
      now: new Date(),
    };
    const result = await adapter.fetch(ctx);
    expect(result.items).toHaveLength(0);
    expect(result.httpCache?.seen).toEqual([]);

    const empty = createHtmlAdapter({
      createClient: fakeClient({ "https://webtrh.cz/poptavky/": "<html></html>" }, []),
    });
    await expect(empty.fetch(ctx)).rejects.toThrow("struktura");
  });
});
