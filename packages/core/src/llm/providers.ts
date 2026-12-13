import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import type { LanguageModel } from "ai";
import type { ResolvedRoute, RouteRegistry } from "./registry";

/** Vytvoří model pro route – v testech se nahrazuje mock modelem. */
export type ModelFactory = (route: ResolvedRoute) => LanguageModel;

/**
 * Stejné dělení jako ve stocks: Gemini přes nativní API (@ai-sdk/google),
 * všichni ostatní přes OpenAI-compatible /chat/completions.
 */
export function createModelFactory(registry: RouteRegistry): ModelFactory {
  const cache = new Map<string, LanguageModel>();
  return (route) => {
    const cached = cache.get(route.id);
    if (cached) return cached;
    const apiKey = registry.apiKey(route.id);
    const model =
      route.kind === "google"
        ? createGoogleGenerativeAI({ apiKey, baseURL: route.baseURL })(route.model)
        : createOpenAICompatible({
            name: route.providerId,
            baseURL: route.baseURL,
            apiKey,
            supportsStructuredOutputs: route.structured === "native",
            includeUsage: true,
          })(route.model);
    cache.set(route.id, model);
    return model;
  };
}

/** Provider options pro konkrétní route (reasoning effort u gpt-oss jako ve stocks). */
export function providerOptionsFor(route: ResolvedRoute) {
  if (route.kind === "openai_compatible" && route.reasoningEffort) {
    return { openaiCompatible: { reasoningEffort: route.reasoningEffort } };
  }
  return undefined;
}
