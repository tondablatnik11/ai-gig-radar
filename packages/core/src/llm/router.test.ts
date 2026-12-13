import { describe, expect, it } from "vitest";
import { z } from "zod";
import { AllRoutesFailedError, LlmBudgetExceededError } from "./router";
import { createTestRouter, httpError, scriptedModel } from "./test-helpers";

const Schema = z.object({ score: z.number().int().min(0).max(100), label: z.string() });
const VALID = '{"score": 80, "label": "ok"}';
const request = (chain: string[], extra: Record<string, unknown> = {}) => ({
  agent: "test",
  schema: Schema,
  system: "system",
  prompt: "prompt",
  chain,
  ...extra,
});

describe("LlmRouter", () => {
  it("vrátí validní výstup první route a zaznamená volání", async () => {
    const a = scriptedModel([VALID]);
    const { router } = createTestRouter({ a_json: a.model });
    const result = await router.run(request(["a_json"]));
    expect(result.output).toEqual({ score: 80, label: "ok" });
    expect(result.route).toBe("a_json");
    expect(result.calls).toHaveLength(1);
    expect(result.calls[0]).toMatchObject({ status: "ok", tokensIn: 100, tokensOut: 50 });
  });

  it("429 → cooldown podle Retry-After a fallback na další route", async () => {
    const a = scriptedModel([httpError(429, { "retry-after": "30" })]);
    const b = scriptedModel([VALID]);
    const { router, quota } = createTestRouter({ a_json: a.model, b_json: b.model });
    const result = await router.run(request(["a_json", "b_json"]));
    expect(result.route).toBe("b_json");
    expect(result.calls.map((call) => call.status)).toEqual(["rate_limited", "ok"]);
    expect(quota.check(["route:a_json"], 10)).toMatchObject({ reason: "cooldown" });
  });

  it("5xx a timeout → další route", async () => {
    const a = scriptedModel([httpError(503)]);
    const timeout = Object.assign(new Error("The operation was aborted due to timeout"), {
      name: "TimeoutError",
    });
    const b = scriptedModel([timeout]);
    const c = scriptedModel([VALID]);
    const { router } = createTestRouter({ a_json: a.model, b_json: b.model, a_prompt: c.model });
    const result = await router.run(request(["a_json", "b_json", "a_prompt"]));
    expect(result.calls.map((call) => `${call.route}:${call.status}`)).toEqual([
      "a_json:http_error",
      "b_json:timeout",
      "a_prompt:ok",
    ]);
  });

  it("nevalidní JSON → oprava na téže route uspěje", async () => {
    const a = scriptedModel(['{"score": "vysoké"}', VALID]);
    const { router } = createTestRouter({ a_prompt: a.model });
    const result = await router.run(request(["a_prompt"]));
    expect(result.repaired).toBe(true);
    expect(result.calls.map((call) => [call.status, call.repair])).toEqual([
      ["invalid_json", false],
      ["ok", true],
    ]);
  });

  it("nevalidní JSON i po opravě → fallback na další route", async () => {
    const a = scriptedModel(["nejsem JSON", "pořád ne"]);
    const b = scriptedModel([VALID]);
    const { router } = createTestRouter({ a_prompt: a.model, b_prompt: b.model });
    const result = await router.run(request(["a_prompt", "b_prompt"]));
    expect(result.route).toBe("b_prompt");
    expect(a.calls()).toBe(2);
    expect(result.calls.map((call) => call.status)).toEqual(["invalid_json", "invalid_json", "ok"]);
  });

  it("json_mode: tolerantně přečte JSON v <think> bloku a ```json ohradě", async () => {
    const a = scriptedModel(['<think>úvaha</think>\n```json\n{"score": 90, "label": "x"}\n```']);
    const { router } = createTestRouter({ a_json: a.model });
    const result = await router.run(request(["a_json"]));
    expect(result.output.score).toBe(90);
    expect(result.repaired).toBe(false);
  });

  it("vyčerpaná kvóta (RPM) → route se přeskočí bez volání", async () => {
    const a = scriptedModel([VALID]);
    const b = scriptedModel([VALID]);
    const { router, quota } = createTestRouter({ a_json: a.model, b_json: b.model });
    quota.record(["route:a_json"], 10);
    quota.record(["route:a_json"], 10); // a_json má rpm 2
    const result = await router.run(request(["a_json", "b_json"], { deadline: 0 }));
    expect(a.calls()).toBe(0);
    expect(result.route).toBe("b_json");
    expect(result.skipped).toEqual([{ route: "a_json", reason: "kvóta rpm" }]);
  });

  it("route bez klíče a vyloučený model se přeskočí", async () => {
    const b = scriptedModel([VALID]);
    const { router } = createTestRouter({ b_json: b.model });
    const result = await router.run(
      request(["nokey", "a_json", "b_json"], { exclude: ["alpha-1"] }),
    );
    expect(result.route).toBe("b_json");
    expect(result.skipped.map((item) => item.reason)).toEqual(["chybí MISSING_KEY", "vyloučeno"]);
  });

  it("401 vyřadí route do konce procesu", async () => {
    const a = scriptedModel([httpError(401), VALID]);
    const b = scriptedModel([VALID, VALID]);
    const { router } = createTestRouter({ a_json: a.model, b_json: b.model });
    await router.run(request(["a_json", "b_json"]));
    const second = await router.run(request(["a_json", "b_json"]));
    expect(a.calls()).toBe(1);
    expect(second.skipped[0]).toEqual({ route: "a_json", reason: "kvóta disabled" });
  });

  it("když selžou všechny routes, vyhodí AllRoutesFailedError se všemi pokusy", async () => {
    const a = scriptedModel([httpError(500)]);
    const b = scriptedModel([httpError(429)]);
    const { router } = createTestRouter({ a_json: a.model, b_json: b.model });
    const error = await router
      .run(request(["a_json", "b_json"], { deadline: 0 }))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(AllRoutesFailedError);
    expect((error as AllRoutesFailedError).calls.map((call) => call.status)).toEqual([
      "http_error",
      "rate_limited",
    ]);
  });

  it("počká na uvolnění minutového limitu a pak zavolá", async () => {
    let now = 1_000_000;
    const a = scriptedModel([VALID]);
    const waits: number[] = [];
    const { router, quota } = createTestRouter(
      { a_json: a.model },
      { now: () => now, sleep: async (ms) => void (waits.push(ms), (now += ms)) },
    );
    quota.record(["route:a_json"], 10);
    quota.record(["route:a_json"], 10);
    const result = await router.run(request(["a_json"]));
    expect(result.route).toBe("a_json");
    expect(waits).toHaveLength(1);
  });

  it("denní limit počtu volání zastaví pipeline", async () => {
    const a = scriptedModel([VALID]);
    const { router } = createTestRouter(
      { a_json: a.model },
      { budget: { maxRequests: 5, maxCostUsd: 0, usedRequests: 5, usedCostUsd: 0 } },
    );
    await expect(router.run(request(["a_json"]))).rejects.toBeInstanceOf(LlmBudgetExceededError);
    expect(a.calls()).toBe(0);
  });
});
