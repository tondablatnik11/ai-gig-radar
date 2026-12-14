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
import { readWebtrhCookie } from "./index";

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

const LOCKED_DETAIL = DETAIL.replace(
  /<article>[\s\S]*<\/article>/,
  "<article> Tato poptávka je dostupná v Premium nebo VIP členství. <a>Změnit členství</a></article>",
);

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

  it("projde další stránky, staré přeskočí a zbytek nechá na příště (backlog)", async () => {
    const requested: string[] = [];
    const page2 = `<html><body>
${box("web-pro-pekarnu", "Web pro pekárnu", "25 - 50 tisíc Kč", null, "před 5 dny")}
${box("stara-poptavka", "Stará poptávka", "do 2 tisíc Kč", null, "před 30 dny")}
</body></html>`;
    const adapter = createHtmlAdapter({
      createClient: fakeClient(
        {
          "https://webtrh.cz/poptavky/": LISTING,
          "https://webtrh.cz/poptavky/strana/2/": page2,
          "https://webtrh.cz/poptavky/strana/3/": "<html></html>",
          "https://webtrh.cz/poptavka/preklad-katalogu-do-anglictiny/": DETAIL,
        },
        requested,
      ),
    });
    const result = await adapter.fetch({
      source: {
        slug: "webtrh",
        config: { parser: "webtrh", listPages: 5, maxDetails: 1 },
        httpCache: {},
      },
      logger,
      now: new Date("2026-12-13T12:00:00Z"),
    });
    // Strana 3 je prázdná → konec výpisu; stará poptávka se nestahuje
    expect(requested).toEqual([
      "https://webtrh.cz/poptavky/",
      "https://webtrh.cz/poptavky/strana/2/",
      "https://webtrh.cz/poptavky/strana/3/",
      "https://webtrh.cz/poptavka/preklad-katalogu-do-anglictiny/",
    ]);
    // Zbývá logo-pro-kavarnu a web-pro-pekarnu
    expect(result.httpCache?.backlog).toBe(2);
  });
});

describe("PoliteHttpClient s cookie", () => {
  const ok = () => new Response("ok");
  it("cookie jde jen na původní origin; přesměrování jinam se nedokončí", async () => {
    const calls: Array<{
      url: string;
      cookie: string | undefined;
      redirect?: RequestInit["redirect"];
    }> = [];
    const routes: Record<string, () => Response> = {
      "https://w.test/robots.txt": () => new Response(""),
      "https://w.test/a": () => new Response(null, { status: 302, headers: { location: "/b" } }),
      "https://w.test/b": ok,
      "https://w.test/c": () =>
        new Response(null, { status: 302, headers: { location: "https://evil.test/x" } }),
    };
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      const url = String(input);
      const headers = (init?.headers ?? {}) as Record<string, string>;
      calls.push({ url, cookie: headers.cookie, redirect: init?.redirect });
      const route = routes[url];
      if (!route) throw new Error(`Nečekaný požadavek ${url}`);
      return route();
    }) as typeof fetch;
    const client = new PoliteHttpClient({ fetchImpl, sleep: async () => {} });

    const response = await client.get("https://w.test/a", { cookie: "sid=1" });
    expect(response.text).toBe("ok");
    expect(calls.find((call) => call.url === "https://w.test/robots.txt")?.cookie).toBeUndefined();
    expect(calls.filter((call) => call.url !== "https://w.test/robots.txt")).toEqual([
      { url: "https://w.test/a", cookie: "sid=1", redirect: "manual" },
      { url: "https://w.test/b", cookie: "sid=1", redirect: "manual" },
    ]);

    await expect(client.get("https://w.test/c", { cookie: "sid=1" })).rejects.toThrow("mimo");
    expect(calls.some((call) => call.url.startsWith("https://evil.test"))).toBe(false);
  });

  it("cookie z env: bez prefixu, odmítne zalomení řádku", () => {
    expect(readWebtrhCookie({ WEBTRH_COOKIE: " Cookie: a=1; b=2 " })).toBe("a=1; b=2");
    expect(readWebtrhCookie({ WEBTRH_COOKIE: "a=1\r\nX-Evil: 1" })).toBeNull();
    expect(readWebtrhCookie({})).toBeNull();
  });
});

describe("webtrh Premium", () => {
  const logger = createLogger("test", { level: "silent" });
  const now = new Date("2026-12-13T12:00:00Z");
  const LOCKED_URL = "https://webtrh.cz/poptavka/preklad-katalogu-do-anglictiny/";

  it("zamčený detail: prázdný popis, příznak locked", () => {
    const detail = parseWebtrhDetail(LOCKED_DETAIL);
    expect(detail.locked).toBe(true);
    expect(detail.description).toBe("");
    expect(parseWebtrhDetail(DETAIL).locked).toBe(false);
  });

  it("bez cookie: zamčená poptávka se uloží jako locked a zapamatuje", async () => {
    const adapter = createHtmlAdapter({
      getCookie: () => null,
      createClient: () => ({
        get: async (url: string) => ({
          status: 200,
          url,
          text: url.endsWith("/poptavky/") ? LISTING : LOCKED_DETAIL,
          etag: null,
          lastModified: null,
          notModified: false,
        }),
      }),
    });
    const result = await adapter.fetch({
      source: {
        slug: "webtrh",
        config: { parser: "webtrh" },
        httpCache: { seen: ["logo-pro-kavarnu"] },
      },
      logger,
      now,
    });
    expect(result.httpCache?.locked).toEqual(["preklad-katalogu-do-anglictiny"]);
    expect(result.httpCache?.premium).toBe("off");
    const job = NormalizedJobSchema.parse(adapter.normalize(result.items[0]!, { now }));
    expect(job.description).toBe("");
    expect(job.raw).toMatchObject({ locked: true });
  });

  it("s cookie: dříve zamčenou poptávku stáhne znovu přihlášeně", async () => {
    const requests: Array<{ url: string; cookie: string | null | undefined }> = [];
    const adapter = createHtmlAdapter({
      getCookie: () => "sid=abc",
      createClient: () => ({
        get: async (url: string, options?: { cookie?: string | null }) => {
          requests.push({ url, cookie: options?.cookie });
          return {
            status: 200,
            url,
            text: url.endsWith("/poptavky/") ? LISTING : DETAIL,
            etag: null,
            lastModified: null,
            notModified: false,
          };
        },
      }),
    });
    const result = await adapter.fetch({
      source: {
        slug: "webtrh",
        config: { parser: "webtrh" },
        httpCache: {
          seen: ["logo-pro-kavarnu", "preklad-katalogu-do-anglictiny"],
          locked: ["preklad-katalogu-do-anglictiny"],
        },
      },
      logger,
      now,
    });
    expect(requests).toEqual([
      { url: "https://webtrh.cz/poptavky/", cookie: undefined },
      { url: LOCKED_URL, cookie: "sid=abc" },
    ]);
    expect(result.items).toHaveLength(1);
    expect(result.httpCache).toMatchObject({ locked: [], premium: "ok" });
    expect(
      NormalizedJobSchema.parse(adapter.normalize(result.items[0]!, { now })).description,
    ).toContain("katalog");
  });

  it("s cookie, ale pořád zamčeno: přihlášení vypršelo, nic nového se neuloží", async () => {
    const adapter = createHtmlAdapter({
      getCookie: () => "sid=old",
      createClient: () => ({
        get: async (url: string) => ({
          status: 200,
          url,
          text: url.endsWith("/poptavky/") ? LISTING : LOCKED_DETAIL,
          etag: null,
          lastModified: null,
          notModified: false,
        }),
      }),
    });
    const result = await adapter.fetch({
      source: {
        slug: "webtrh",
        config: { parser: "webtrh" },
        httpCache: {
          seen: ["logo-pro-kavarnu", "preklad-katalogu-do-anglictiny"],
          locked: ["preklad-katalogu-do-anglictiny"],
        },
      },
      logger,
      now,
    });
    expect(result.items).toHaveLength(0);
    expect(result.httpCache).toMatchObject({
      locked: ["preklad-katalogu-do-anglictiny"],
      premium: "expired",
    });
  });
});
