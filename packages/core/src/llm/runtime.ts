import type { Logger } from "../logger";
import { loadLlmConfig, type AgentsConfig, type ModelsConfig } from "./config";
import { createModelFactory, type ModelFactory } from "./providers";
import { QuotaManager, type DailyUsage } from "./quota";
import { RouteRegistry } from "./registry";
import { LlmRouter } from "./router";

/** Dnešní spotřeba načtená z llm_calls (viz db/llm-calls.ts). */
export interface TodayLlmUsage {
  byRoute: Map<string, DailyUsage & { provider: string }>;
  requests: number;
  costUsd: number;
}

export interface LlmRuntime {
  models: ModelsConfig;
  agents: AgentsConfig;
  registry: RouteRegistry;
  quota: QuotaManager;
  router: LlmRouter;
}

/**
 * Sestaví LLM vrstvu: registr routes z env, kvóty (dosypané dnešní spotřebou) a router
 * s denní pojistkou počtu volání a nákladů.
 */
export function createLlmRuntime(options: {
  env: Record<string, string | undefined>;
  logger: Logger;
  maxRequestsPerDay: number;
  maxCostUsdPerDay: number;
  today?: TodayLlmUsage;
  modelFactory?: ModelFactory;
}): LlmRuntime {
  const { models, agents } = loadLlmConfig();
  const registry = new RouteRegistry(models, options.env);
  const quota = new QuotaManager();
  quota.configure(registry.quotaLimits());

  const providerTotals = new Map<string, DailyUsage>();
  for (const [route, usage] of options.today?.byRoute ?? []) {
    quota.seedDaily(`route:${route}`, usage);
    const total = providerTotals.get(usage.provider) ?? { requests: 0, tokens: 0 };
    total.requests += usage.requests;
    total.tokens += usage.tokens;
    providerTotals.set(usage.provider, total);
  }
  for (const [provider, usage] of providerTotals) quota.seedDaily(`provider:${provider}`, usage);

  const router = new LlmRouter({
    registry,
    quota,
    modelFactory: options.modelFactory ?? createModelFactory(registry),
    logger: options.logger,
    budget: {
      maxRequests: options.maxRequestsPerDay,
      maxCostUsd: options.maxCostUsdPerDay,
      usedRequests: options.today?.requests ?? 0,
      usedCostUsd: options.today?.costUsd ?? 0,
    },
  });
  return { models, agents, registry, quota, router };
}
