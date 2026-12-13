import { describe, expect, it } from "vitest";
import { classifyError, parseRetryAfter } from "./errors";
import { extractJsonObject } from "./json";
import { costUsd } from "./pricing";
import { QuotaManager } from "./quota";
import { loadLlmConfig } from "./config";
import { RouteRegistry } from "./registry";
import { httpError } from "./test-helpers";

describe("QuotaManager", () => {
  const setup = (limits: Record<string, number>, start = Date.parse("2026-12-13T10:00:00Z")) => {
    let now = start;
    const quota = new QuotaManager({ now: () => now });
    quota.configure(new Map([["route:x", limits]]));
    return { quota, advance: (ms: number) => (now += ms) };
  };

  it("RPM: po vyčerpání čeká, dokud nejstarší volání nevyprší", () => {
    const { quota, advance } = setup({ rpm: 2 });
    quota.record(["route:x"], 1);
    advance(10_000);
    quota.record(["route:x"], 1);
    expect(quota.check(["route:x"], 1)).toEqual({
      key: "route:x",
      reason: "rpm",
      retryAfterMs: 50_000,
    });
    advance(50_000);
    expect(quota.check(["route:x"], 1)).toBeNull();
  });

  it("TPM: odhad, který se nevejde, je odmítnut", () => {
    const { quota } = setup({ tpm: 8000 });
    quota.record(["route:x"], 6000);
    expect(quota.check(["route:x"], 3000)?.reason).toBe("tpm");
    expect(quota.check(["route:x"], 1500)).toBeNull();
  });

  it("RPD s 10% rezervou a reset o půlnoci UTC", () => {
    const { quota, advance } = setup({ rpd: 10 }, Date.parse("2026-12-13T23:00:00Z"));
    quota.seedDaily("route:x", { requests: 9, tokens: 0 });
    expect(quota.check(["route:x"], 1)).toEqual({
      key: "route:x",
      reason: "rpd",
      retryAfterMs: null,
    });
    advance(2 * 3_600_000);
    expect(quota.check(["route:x"], 1)).toBeNull();
  });

  it("sdílený limit providera omezí všechny jeho routes", () => {
    const quota = new QuotaManager();
    quota.configure(new Map([["provider:or", { rpd: 2 }]]));
    quota.record(["route:a", "provider:or"], 1);
    quota.record(["route:b", "provider:or"], 1);
    expect(quota.check(["route:c", "provider:or"], 1)?.reason).toBe("rpd");
  });
});

describe("chyby a hlavičky", () => {
  const now = Date.parse("2026-12-13T10:00:00Z");
  it("Retry-After v sekundách, ms, HTTP datu i Groq formátu", () => {
    expect(parseRetryAfter({ "Retry-After": "7" })).toBe(7000);
    expect(parseRetryAfter({ "retry-after-ms": "1500" })).toBe(1500);
    expect(parseRetryAfter({ "retry-after": "Sun, 13 Dec 2026 10:00:30 GMT" }, now)).toBe(30_000);
    expect(parseRetryAfter({ "x-ratelimit-reset-tokens": "1m2.5s" })).toBe(62_500);
    expect(parseRetryAfter({})).toBeNull();
  });
  it("klasifikace HTTP stavů", () => {
    expect(classifyError(httpError(429, { "retry-after": "3" }))).toMatchObject({
      status: "rate_limited",
      retryAfterMs: 3000,
    });
    expect(classifyError(httpError(401))).toMatchObject({
      status: "http_error",
      disableRoute: true,
    });
    expect(classifyError(httpError(502))).toMatchObject({
      status: "http_error",
      disableRoute: false,
    });
    expect(classifyError(Object.assign(new Error("x"), { name: "TimeoutError" })).status).toBe(
      "timeout",
    );
  });
});

describe("JSON a cena", () => {
  it("vytáhne JSON z think bloku, ohrady i okolního textu", () => {
    expect(extractJsonObject('<think>{"no":1}</think> Výsledek: {"a": 1} hotovo')).toEqual({
      a: 1,
    });
    expect(extractJsonObject('```json\n{"b":2}\n```')).toEqual({ b: 2 });
    expect(extractJsonObject("bez JSON")).toBeNull();
  });
  it("free tier stojí 0, placený podle ceníku", () => {
    expect(costUsd(undefined, 1000, 1000)).toBe(0);
    expect(costUsd({ inputPerMTokUsd: 0.5, outputPerMTokUsd: 1.5 }, 2000, 1000)).toBe(0.0025);
  });
});

describe("config/models.json", () => {
  it("registr obsahuje všech 19 routes ze stocks a bez klíčů je nic nedostupné", () => {
    const { models, agents } = loadLlmConfig();
    expect(Object.keys(models.routes)).toHaveLength(19);
    const registry = new RouteRegistry(models, {});
    expect(registry.list().every((route) => !route.available)).toBe(true);
    expect(agents.agents.triage?.chain.length).toBeGreaterThanOrEqual(5);
  });
  it("modelEnv přepíše model a NVIDIA bere první vyplněný klíč", () => {
    const { models } = loadLlmConfig();
    const registry = new RouteRegistry(models, {
      GROQ_API_KEY: "g",
      GROQ_MODEL: "custom/m",
      NVIDIA_KIMI_API_KEY: "k",
    });
    expect(registry.get("groq_qwen").model).toBe("custom/m");
    expect(registry.get("nvidia_glm")).toMatchObject({
      available: true,
      keyEnvName: "NVIDIA_KIMI_API_KEY",
    });
    expect(registry.get("nvidia_nemotron_ultra").available).toBe(false);
    expect(registry.get("cloudflare").available).toBe(false);
  });
});
