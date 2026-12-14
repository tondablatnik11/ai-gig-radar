import { describe, expect, it } from "vitest";
import { fetchPageSpeed } from "./pagespeed";

describe("fetchPageSpeed", () => {
  it("převede skóre kategorií 0–1 na 0–100 a pošle mobilní strategii a klíč", async () => {
    let requested = "";
    const result = await fetchPageSpeed("https://priklad.cz/", {
      apiKey: "test-key",
      fetch: (async (url: string) => {
        requested = url;
        return new Response(
          JSON.stringify({
            lighthouseResult: {
              categories: {
                performance: { score: 0.42 },
                seo: { score: 0.9 },
                accessibility: { score: 0.755 },
              },
            },
          }),
          { status: 200 },
        );
      }) as unknown as typeof fetch,
    });
    expect(result).toEqual({ performance: 42, seo: 90, accessibility: 76 });
    const url = new URL(requested);
    expect(url.host).toBe("pagespeedonline.googleapis.com");
    expect(url.searchParams.get("strategy")).toBe("MOBILE");
    expect(url.searchParams.getAll("category")).toEqual(["PERFORMANCE", "SEO", "ACCESSIBILITY"]);
    expect(url.searchParams.get("key")).toBe("test-key");
    expect(url.searchParams.get("url")).toBe("https://priklad.cz/");
  });

  it("429 nebo chybějící skóre vrátí null", async () => {
    const limited = await fetchPageSpeed("https://priklad.cz/", {
      fetch: (async () => new Response("quota", { status: 429 })) as unknown as typeof fetch,
    });
    expect(limited).toBeNull();
    const partial = await fetchPageSpeed("https://priklad.cz/", {
      fetch: (async () =>
        new Response(JSON.stringify({ lighthouseResult: { categories: {} } }), {
          status: 200,
        })) as unknown as typeof fetch,
    });
    expect(partial).toBeNull();
  });
});
