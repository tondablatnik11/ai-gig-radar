import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { pino } from "pino";
import type { ModelsConfig } from "./config";
import { QuotaManager } from "./quota";
import { RouteRegistry } from "./registry";
import { LlmRouter, type DailyBudget } from "./router";

// Pomocníci pro testy routeru (mock modely místo skutečných providerů).

type DoGenerate = NonNullable<ConstructorParameters<typeof MockLanguageModelV4>[0]>["doGenerate"];
type GenerateFn = Extract<DoGenerate, (...args: never[]) => unknown>;
type GenerateResult = Awaited<ReturnType<GenerateFn>>;

export function textResult(text: string, tokensIn = 100, tokensOut = 50): GenerateResult {
  return {
    content: [{ type: "text", text }],
    finishReason: { unified: "stop", raw: "stop" },
    usage: {
      inputTokens: { total: tokensIn, noCache: tokensIn, cacheRead: 0, cacheWrite: 0 },
      outputTokens: { total: tokensOut, text: tokensOut, reasoning: 0 },
    },
    warnings: [],
  };
}

export function httpError(statusCode: number, headers: Record<string, string> = {}): APICallError {
  return new APICallError({
    message: `HTTP ${statusCode}`,
    url: "https://example.invalid/v1/chat/completions",
    requestBodyValues: {},
    statusCode,
    responseHeaders: headers,
    isRetryable: statusCode === 429 || statusCode >= 500,
  });
}

/** Mock model: postupně vrací odpovědi / vyhazuje chyby ze seznamu. */
export function scriptedModel(steps: Array<string | Error>) {
  let index = 0;
  const model = new MockLanguageModelV4({
    doGenerate: async () => {
      const step = steps[Math.min(index, steps.length - 1)];
      index += 1;
      if (step instanceof Error) throw step;
      return textResult(step ?? "");
    },
  });
  return { model, calls: () => index };
}

export const TEST_MODELS: ModelsConfig = {
  providers: {
    alpha: {
      kind: "openai_compatible",
      baseURL: "https://alpha.invalid/v1",
      keyEnv: ["ALPHA_KEY"],
    },
    beta: { kind: "openai_compatible", baseURL: "https://beta.invalid/v1", keyEnv: ["BETA_KEY"] },
    shared: {
      kind: "openai_compatible",
      baseURL: "https://shared.invalid/v1",
      keyEnv: ["SHARED_KEY"],
      limits: { rpd: 10 },
    },
  },
  routes: {
    a_json: { provider: "alpha", model: "alpha-1", structured: "json_mode", limits: { rpm: 2 } },
    a_prompt: { provider: "alpha", model: "alpha-2", structured: "prompt" },
    b_json: { provider: "beta", model: "beta-1", structured: "json_mode" },
    b_prompt: { provider: "beta", model: "beta-2", structured: "prompt" },
    nokey: { provider: "shared", model: "shared-1", keyEnv: ["MISSING_KEY"], structured: "prompt" },
  },
};

export const TEST_ENV = { ALPHA_KEY: "a", BETA_KEY: "b", SHARED_KEY: "s" };

export function createTestRouter(
  models: Record<string, ReturnType<typeof scriptedModel>["model"]>,
  options: { now?: () => number; budget?: DailyBudget; sleep?: (ms: number) => Promise<void> } = {},
) {
  const registry = new RouteRegistry(TEST_MODELS, TEST_ENV);
  const quota = new QuotaManager(options.now ? { now: options.now } : {});
  quota.configure(registry.quotaLimits());
  const router = new LlmRouter({
    registry,
    quota,
    modelFactory: (route) => {
      const model = models[route.id];
      if (!model) throw new Error(`Test nemá model pro ${route.id}`);
      return model;
    },
    logger: pino({ level: "silent" }),
    sleep: options.sleep ?? (async () => {}),
    ...(options.now ? { now: options.now } : {}),
    ...(options.budget ? { budget: options.budget } : {}),
  });
  return { router, quota, registry };
}
