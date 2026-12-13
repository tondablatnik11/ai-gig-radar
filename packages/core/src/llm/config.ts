import { z } from "zod";
import agentsJson from "../../../../config/agents.json" with { type: "json" };
import modelsJson from "../../../../config/models.json" with { type: "json" };

// ---------------------------------------------------------------------------------------
// Konfigurace LLM: registr routes (config/models.json) a řetězy agentů (config/agents.json).
// Modely a klíče se mění jen v konfiguraci / env, nikdy v kódu.
// ---------------------------------------------------------------------------------------

export const STRUCTURED_MODES = ["native", "json_mode", "prompt"] as const;
/**
 * native    – JSON schema přímo u providera (Gemini responseSchema / json_schema),
 * json_mode – response_format json_object + validace Zodem (jako ve stocks),
 * prompt    – JSON jen instrukcí v promptu (NVIDIA NIM apod.) + tolerantní parsování.
 */
export type StructuredMode = (typeof STRUCTURED_MODES)[number];

const positiveInt = z.number().int().positive();

export const LimitsSchema = z
  .object({
    rpm: positiveInt.optional(),
    rpd: positiveInt.optional(),
    tpm: positiveInt.optional(),
    tpd: positiveInt.optional(),
  })
  .strict();
export type Limits = z.infer<typeof LimitsSchema>;

const PricingSchema = z
  .object({
    inputPerMTokUsd: z.number().min(0),
    outputPerMTokUsd: z.number().min(0),
  })
  .strict();
export type Pricing = z.infer<typeof PricingSchema>;

const ProviderSchema = z
  .object({
    kind: z.enum(["openai_compatible", "google"]),
    baseURL: z.url(),
    baseURLEnv: z.string().optional(),
    keyEnv: z.array(z.string().min(1)).min(1),
    requiresEnv: z.array(z.string().min(1)).optional(),
    limits: LimitsSchema.optional(),
    limitsSource: z.string().optional(),
    note: z.string().optional(),
  })
  .strict();
export type ProviderConfig = z.infer<typeof ProviderSchema>;

const RouteSchema = z
  .object({
    provider: z.string().min(1),
    model: z.string().min(1),
    modelEnv: z.string().optional(),
    keyEnv: z.array(z.string().min(1)).min(1).optional(),
    structured: z.enum(STRUCTURED_MODES),
    reasoningEffort: z.enum(["none", "minimal", "low", "medium", "high"]).optional(),
    timeoutMs: positiveInt.optional(),
    limits: LimitsSchema.optional(),
    limitsSource: z.string().optional(),
    pricing: PricingSchema.optional(),
    stocksUse: z.string().optional(),
  })
  .strict();
export type RouteConfig = z.infer<typeof RouteSchema>;

export const ModelsConfigSchema = z
  .object({
    $comment: z.string().optional(),
    providers: z.record(z.string(), ProviderSchema),
    routes: z.record(z.string(), RouteSchema),
  })
  .superRefine((config, ctx) => {
    for (const [id, route] of Object.entries(config.routes)) {
      if (!config.providers[route.provider]) {
        ctx.addIssue({
          code: "custom",
          path: ["routes", id, "provider"],
          message: `Neznámý provider "${route.provider}"`,
        });
      }
    }
  });
export type ModelsConfig = z.infer<typeof ModelsConfigSchema>;

export const AgentConfigSchema = z
  .object({
    chain: z.array(z.string().min(1)).min(1),
    temperature: z.number().min(0).max(2).default(0.1),
    maxOutputTokens: positiveInt.default(2048),
    timeoutMs: positiveInt.default(60_000),
  })
  .strict();
export type AgentConfig = z.infer<typeof AgentConfigSchema>;

export const AgentsConfigSchema = z.object({
  $comment: z.string().optional(),
  agents: z.record(z.string(), AgentConfigSchema),
});
export type AgentsConfig = z.infer<typeof AgentsConfigSchema>;

/** Ověří, že řetězy agentů odkazují jen na existující routes. */
export function validateAgentChains(agents: AgentsConfig, models: ModelsConfig): void {
  for (const [agent, config] of Object.entries(agents.agents)) {
    for (const route of config.chain) {
      if (!models.routes[route]) {
        throw new Error(`Agent "${agent}" odkazuje na neznámou route "${route}"`);
      }
    }
  }
}

let cached: { models: ModelsConfig; agents: AgentsConfig } | null = null;

/** Načte a zvaliduje konfiguraci z repa (config/*.json). */
export function loadLlmConfig(): { models: ModelsConfig; agents: AgentsConfig } {
  if (cached) return cached;
  const models = ModelsConfigSchema.parse(modelsJson);
  const agents = AgentsConfigSchema.parse(agentsJson);
  validateAgentChains(agents, models);
  cached = { models, agents };
  return cached;
}

/** Konfigurace jednoho agenta; neznámý agent je chyba konfigurace. */
export function getAgentConfig(agents: AgentsConfig, agent: string): AgentConfig {
  const config = agents.agents[agent];
  if (!config) throw new Error(`Agent "${agent}" není v config/agents.json`);
  return config;
}
