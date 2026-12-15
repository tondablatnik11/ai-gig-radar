import type { AuditCheck, CheckId } from "@gig-radar/core/schemas";
import { describe, expect, it } from "vitest";
import { HttpStatusError, RobotsDisallowedError, type HttpResponse } from "../http";
import { analyzeHtml, auditWebsite, extractExcerpt, pageSpeedChecks } from "./audit";

// Audit webu podniku nad syntetickým HTML (žádné skutečné kontakty).

const now = new Date("2026-12-14T12:00:00Z");
const base = {
  url: "https://priklad.cz/",
  finalUrl: "https://priklad.cz/",
  category: "shop" as const,
  now,
};

function check(checks: AuditCheck[], id: CheckId): AuditCheck | undefined {
  return checks.find((item) => item.id === id);
}

function page(head: string, body: string): string {
  return `<!doctype html><html><head>${head}</head><body>${body}</body></html>`;
}

describe("analyzeHtml", () => {
  it("chybějící viewport je fail, přítomný pass", () => {
    expect(check(analyzeHtml(page("<title>Krám</title>", ""), base), "viewport")?.status).toBe(
      "fail",
    );
    const ok = analyzeHtml(
      page('<meta name="viewport" content="width=device-width, initial-scale=1">', ""),
      base,
    );
    expect(check(ok, "viewport")?.status).toBe("pass");
  });

  it("rok v copyrightu: starý fail, předloňský warn, aktuální pass", () => {
    const old = analyzeHtml(page("", "<footer>© 2016 Krám</footer>"), base);
    expect(check(old, "copyright_year")).toEqual({
      id: "copyright_year",
      status: "fail",
      value: "2016",
    });
    const recent = analyzeHtml(page("", "<footer>Copyright 2010–2024</footer>"), base);
    expect(check(recent, "copyright_year")).toMatchObject({ status: "warn", value: "2024" });
    const fresh = analyzeHtml(page("", "<footer>&copy; 2026</footer>"), base);
    expect(check(fresh, "copyright_year")?.status).toBe("pass");
    expect(check(analyzeHtml(page("", "<p>bez roku</p>"), base), "copyright_year")?.status).toBe(
      "na",
    );
  });

  it("generátor: stará verze WordPressu je warn s hodnotou", () => {
    const checks = analyzeHtml(page('<meta name="generator" content="WordPress 4.9">', ""), base);
    expect(check(checks, "generator")).toEqual({
      id: "generator",
      status: "warn",
      value: "WordPress 4.9",
    });
  });

  it("restaurace bez menu je fail, obchod menu nepotřebuje", () => {
    const html = page("", "<p>Vítejte v naší restauraci</p>");
    expect(check(analyzeHtml(html, { ...base, category: "food" }), "menu_or_prices")?.status).toBe(
      "fail",
    );
    expect(check(analyzeHtml(html, base), "menu_or_prices")?.status).toBe("na");
    const withMenu = page("", "<a href='/menu'>Jídelní lístek</a>");
    expect(
      check(analyzeHtml(withMenu, { ...base, category: "food" }), "menu_or_prices")?.status,
    ).toBe("pass");
  });

  it("http adresa přesměrovaná na https", () => {
    const checks = analyzeHtml(page("", ""), { ...base, url: "http://priklad.cz/" });
    expect(check(checks, "https")?.status).toBe("pass");
    expect(check(checks, "http_redirect")?.status).toBe("pass");
    const plain = analyzeHtml(page("", ""), {
      ...base,
      url: "http://priklad.cz/",
      finalUrl: "http://priklad.cz/",
    });
    expect(check(plain, "https")?.status).toBe("fail");
    expect(check(plain, "http_redirect")?.status).toBe("fail");
  });

  it("odkazy na sociální sítě vypíše", () => {
    const checks = analyzeHtml(
      page(
        "",
        '<a href="https://www.facebook.com/kram">FB</a><a href="https://instagram.com/kram">IG</a>',
      ),
      base,
    );
    expect(check(checks, "social_links")).toEqual({
      id: "social_links",
      status: "pass",
      value: "facebook, instagram",
    });
    expect(check(analyzeHtml(page("", ""), base), "social_links")?.status).toBe("warn");
  });

  it("kontakty, rezervace a otevírací doba", () => {
    const html = page(
      "",
      "<p>Tel.: +420 777 123 456</p><a href='mailto:info@priklad.cz'>napište</a><p>Hlavní 1, 350 02 Cheb</p><p>Otevírací doba: Po–Pá 9–17</p><a href='https://reservio.com/x'>Rezervace</a>",
    );
    const checks = analyzeHtml(html, { ...base, category: "beauty" });
    expect(check(checks, "contact_phone")?.status).toBe("pass");
    expect(check(checks, "contact_email")?.status).toBe("pass");
    expect(check(checks, "address")?.status).toBe("pass");
    expect(check(checks, "opening_hours")?.status).toBe("pass");
    expect(check(checks, "booking")?.status).toBe("pass");
    const empty = analyzeHtml(page("", "<p>Ahoj</p>"), { ...base, category: "beauty" });
    expect(check(empty, "contact_phone")?.status).toBe("fail");
    expect(check(empty, "booking")?.status).toBe("fail");
    expect(check(analyzeHtml(page("", ""), base), "booking")?.status).toBe("na");
  });

  it("SEO základ: title, description, Open Graph, strukturovaná data", () => {
    const checks = analyzeHtml(
      page(
        '<title>Pekárna Na Rohu – čerstvé pečivo v Chebu</title><meta name="description" content="Pečeme denně."><meta property="og:image" content="x.jpg"><script type="application/ld+json">{"@type":"Bakery"}</script>',
        "",
      ),
      base,
    );
    expect(check(checks, "title")?.status).toBe("pass");
    expect(check(checks, "meta_description")?.status).toBe("pass");
    expect(check(checks, "open_graph")?.status).toBe("pass");
    expect(check(checks, "structured_data")).toMatchObject({ status: "pass", value: "Bakery" });
    const bare = analyzeHtml(page("", ""), base);
    expect(check(bare, "title")?.status).toBe("fail");
    expect(check(bare, "meta_description")?.status).toBe("warn");
  });

  it("zastaralá technika: Flash a rámy jsou fail", () => {
    const checks = analyzeHtml(
      page("", '<frameset><frame src="a.html"></frameset><embed src="intro.swf">'),
      base,
    );
    expect(check(checks, "legacy_tech")).toMatchObject({ status: "fail" });
    expect(check(checks, "legacy_tech")?.value).toContain("Flash");
  });
});

describe("pageSpeedChecks", () => {
  it("rozdělí skóre do pásem a bez měření vrátí na", () => {
    const checks = pageSpeedChecks({ performance: 42, seo: 91, accessibility: 70 });
    expect(checks).toEqual([
      { id: "pagespeed_performance", status: "fail", value: "42" },
      { id: "pagespeed_seo", status: "pass", value: "91" },
      { id: "pagespeed_accessibility", status: "warn", value: "70" },
    ]);
    expect(pageSpeedChecks(null).every((item) => item.status === "na")).toBe(true);
  });
});

describe("extractExcerpt", () => {
  it("vrátí čistý text bez skriptů a stylů, nejvýš 3000 znaků", () => {
    const html = page("<style>p{}</style><script>alert(1)</script>", `<p>Ahoj   světe</p>`);
    expect(extractExcerpt(html)).toBe("Ahoj světe");
    expect(extractExcerpt(page("", `<p>${"a ".repeat(4000)}</p>`)).length).toBeLessThanOrEqual(
      3000,
    );
  });
});

describe("auditWebsite", () => {
  const response = (overrides: Partial<HttpResponse> = {}): HttpResponse => ({
    status: 200,
    url: "https://priklad.cz/",
    text: page("<title>Krám u nádraží v Chebu</title>", "<p>Vítejte</p>"),
    etag: null,
    lastModified: null,
    notModified: false,
    contentType: "text/html; charset=utf-8",
    ...overrides,
  });

  it("robots.txt zakazuje → jediná kontrola reachable fail", async () => {
    const result = await auditWebsite("https://priklad.cz/", {
      http: {
        get: async () => {
          throw new RobotsDisallowedError("https://priklad.cz/");
        },
      },
      category: "shop",
      now,
    });
    expect(result.checks).toHaveLength(1);
    expect(result.checks[0]).toMatchObject({ id: "reachable", status: "fail" });
    expect(result.checks[0]?.value).toContain("robots");
    expect(result.excerpt).toBe("");
  });

  it("HTTP chyba i ne-HTML obsah se zapíší jako nedostupnost", async () => {
    const forbidden = await auditWebsite("https://priklad.cz/", {
      http: {
        get: async () => {
          throw new HttpStatusError("https://priklad.cz/", 403);
        },
      },
      category: "shop",
      now,
    });
    expect(forbidden.checks[0]?.value).toContain("403");
    const pdf = await auditWebsite("https://priklad.cz/", {
      http: { get: async () => response({ contentType: "application/pdf" }) },
      category: "shop",
      now,
    });
    expect(pdf.checks[0]).toMatchObject({ id: "reachable", status: "fail" });
  });

  it("síťová chyba uvede srozumitelnou příčinu podle kódu", async () => {
    const failing = (code: string) => ({
      get: async () => {
        throw new TypeError("fetch failed", { cause: Object.assign(new Error(code), { code }) });
      },
    });
    const reason = async (code: string) =>
      (await auditWebsite("https://priklad.cz/", { http: failing(code), category: "shop", now }))
        .checks[0]?.value;
    expect(await reason("ENOTFOUND")).toContain("doména");
    expect(await reason("CERT_HAS_EXPIRED")).toContain("certifikát");
    expect(await reason("ECONNREFUSED")).toContain("spojení");
  });

  it("přesměrování na Facebook = podnik vlastní web nemá", async () => {
    const result = await auditWebsite("https://priklad.cz/", {
      http: { get: async () => response({ url: "https://www.facebook.com/kram" }) },
      category: "shop",
      now,
    });
    expect(result.checks).toEqual([
      { id: "reachable", status: "fail", value: "web přesměrovává na facebook" },
    ]);
  });

  it("dostupný web: kontroly HTML + PageSpeed + výtah textu", async () => {
    const result = await auditWebsite("https://priklad.cz/", {
      http: { get: async () => response() },
      pagespeed: async () => ({ performance: 95, seo: 80, accessibility: 40 }),
      category: "shop",
      now,
    });
    expect(check(result.checks, "reachable")?.status).toBe("pass");
    expect(check(result.checks, "pagespeed_accessibility")?.status).toBe("fail");
    expect(result.pagespeed).toEqual({ performance: 95, seo: 80, accessibility: 40 });
    expect(result.excerpt).toContain("Vítejte");
  });

  it("selhání PageSpeed audit neshodí", async () => {
    const result = await auditWebsite("https://priklad.cz/", {
      http: { get: async () => response() },
      pagespeed: async () => {
        throw new Error("kvóta");
      },
      category: "shop",
      now,
    });
    expect(result.pagespeed).toBeNull();
    expect(check(result.checks, "pagespeed_performance")?.status).toBe("na");
  });
});
