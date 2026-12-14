import { describe, expect, it } from "vitest";
import { PoliteHttpClient } from "./http";
import { assertPublicUrl, isPrivateAddress } from "./http-guard";

// Ochrana při stahování cizích webů (adresy z OpenStreetMap může upravit kdokoli).

describe("isPrivateAddress", () => {
  it("pozná lokální, privátní, link-local, CGNAT a IPv6 lokální adresy", () => {
    for (const address of [
      "127.0.0.1",
      "10.1.2.3",
      "172.16.0.1",
      "172.31.255.255",
      "192.168.1.1",
      "169.254.169.254",
      "100.64.0.1",
      "0.0.0.0",
      "::1",
      "fe80::1",
      "fd00::1",
      "::ffff:127.0.0.1",
    ]) {
      expect(isPrivateAddress(address), address).toBe(true);
    }
    // IPv4 zabalená do IPv6 v hex tvaru (tak ji normalizuje parser URL), NAT64, 6to4, IPv4-compatible
    for (const address of [
      "::ffff:7f00:1",
      "::ffff:a9fe:a9fe",
      "0:0:0:0:0:ffff:7f00:0001",
      "64:ff9b::a9fe:a9fe",
      "64:ff9b::10.0.0.1",
      "2002:7f00:1::",
      "::127.0.0.1",
      "::7f00:1",
      "64:ff9b:1::a9fe:a9fe",
      "64:ff9b::5db8:d822",
      "2001:0:4136:e378::1",
      "100::1",
      "3fff::1",
    ]) {
      expect(isPrivateAddress(address), address).toBe(true);
    }
    for (const address of [
      "93.184.216.34",
      "172.32.0.1",
      "2a00:1450:4014::200e",
      "::ffff:5db8:d822",
      "2002:5db8:d822::",
    ]) {
      expect(isPrivateAddress(address), address).toBe(false);
    }
  });
});

describe("assertPublicUrl", () => {
  const lookup = (address: string) => async () => [{ address, family: 4 }];

  it("odmítne IP literál, localhost, nestandardní port i jméno, které vede na privátní adresu", async () => {
    await expect(assertPublicUrl(new URL("http://169.254.169.254/latest"))).rejects.toThrow(
      "neveřejnou",
    );
    await expect(assertPublicUrl(new URL("http://localhost/"))).rejects.toThrow("neveřejnou");
    await expect(assertPublicUrl(new URL("http://[::ffff:127.0.0.1]/"))).rejects.toThrow(
      "neveřejnou",
    );
    await expect(assertPublicUrl(new URL("https://priklad.cz:8443/"))).rejects.toThrow("port");
    await expect(
      assertPublicUrl(new URL("https://zly.example/"), { lookup: lookup("10.0.0.5") }),
    ).rejects.toThrow("neveřejnou");
  });

  it("veřejnou adresu propustí", async () => {
    await expect(
      assertPublicUrl(new URL("https://priklad.cz/"), { lookup: lookup("93.184.216.34") }),
    ).resolves.toBeUndefined();
  });
});

describe("PoliteHttpClient s ochranou a limitem velikosti", () => {
  it("ověří každý krok přesměrování a zastaví se na neveřejné adrese", async () => {
    const requested: string[] = [];
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input);
      requested.push(url);
      if (url.endsWith("/robots.txt")) return new Response("", { status: 404 });
      return new Response("", {
        status: 302,
        headers: { location: "http://169.254.169.254/latest/meta-data" },
      });
    }) as typeof fetch;
    const guarded: string[] = [];
    const client = new PoliteHttpClient({
      fetchImpl,
      sleep: async () => {},
      guard: async (url) => {
        guarded.push(url.href);
        if (url.hostname === "169.254.169.254") throw new Error("neveřejná adresa");
      },
    });
    await expect(client.get("https://priklad.cz/")).rejects.toThrow("neveřejná");
    expect(requested).not.toContain("http://169.254.169.254/latest/meta-data");
    expect(guarded).toContain("http://169.254.169.254/latest/meta-data");
  });

  it("tělo delší než maxBytes ořízne a Content-Length nad limit odmítne", async () => {
    const big = "a".repeat(5000);
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.endsWith("/robots.txt")) return new Response("", { status: 404 });
      if (url.includes("declared")) {
        return new Response("x", { status: 200, headers: { "content-length": "999999" } });
      }
      return new Response(big, { status: 200, headers: { "content-type": "text/html" } });
    }) as typeof fetch;
    const client = new PoliteHttpClient({ fetchImpl, sleep: async () => {}, maxBytes: 1000 });
    const response = await client.get("https://priklad.cz/");
    expect(response.text.length).toBe(1000);
    await expect(client.get("https://priklad.cz/declared")).rejects.toThrow("příliš velká");
  });

  it("limit velikosti platí i pro robots.txt (čte se jen začátek proudu)", async () => {
    let chunks = 0;
    const encoder = new TextEncoder();
    const fetchImpl = (async (input: string | URL | Request) => {
      if (!String(input).endsWith("/robots.txt")) return new Response("ok", { status: 200 });
      const stream = new ReadableStream<Uint8Array>({
        pull(controller) {
          chunks += 1;
          if (chunks > 50) controller.close();
          else
            controller.enqueue(
              encoder.encode(chunks === 1 ? "User-agent: *\nDisallow: /tajne\n" : "#".repeat(1000)),
            );
        },
      });
      return new Response(stream, { status: 200 });
    }) as typeof fetch;
    const client = new PoliteHttpClient({ fetchImpl, sleep: async () => {}, maxBytes: 3000 });
    await expect(client.get("https://priklad.cz/tajne")).rejects.toThrow("robots");
    expect(chunks).toBeLessThan(10);
  });
});
