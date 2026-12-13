import type { Limits, ModelsConfig, Pricing, StructuredMode } from "./config";

/** Route připravená k volání. Neobsahuje API klíč, takže ji lze bezpečně logovat. */
export interface ResolvedRoute {
  id: string;
  providerId: string;
  kind: "openai_compatible" | "google";
  baseURL: string;
  model: string;
  structured: StructuredMode;
  reasoningEffort: string | undefined;
  timeoutMs: number | undefined;
  /** Název env proměnné, ze které se vzal klíč (jen název, nikdy hodnota). */
  keyEnvName: string | null;
  available: boolean;
  unavailableReason: string | null;
  limits: Limits;
  providerLimits: Limits | undefined;
  limitsSource: string | undefined;
  pricing: Pricing | undefined;
  stocksUse: string | undefined;
}

type Env = Record<string, string | undefined>;

const nonEmpty = (value: string | undefined): string | null =>
  value !== undefined && value.trim() !== "" ? value.trim() : null;

/** Dosadí {PROMĚNNÁ} v URL (např. Cloudflare account id). */
function expandTemplate(template: string, env: Env): string | null {
  let missing = false;
  const result = template.replace(/\{([A-Z0-9_]+)\}/g, (_, name: string) => {
    const value = nonEmpty(env[name]);
    if (value === null) missing = true;
    return value ?? "";
  });
  return missing ? null : result;
}

/**
 * Registr routes nad konfigurací a proměnnými prostředí – obdoba ROUTES + route_available()
 * ze stocks. Klíče drží odděleně od veřejných dat route.
 */
export class RouteRegistry {
  private readonly routes = new Map<string, ResolvedRoute>();
  private readonly keys = new Map<string, string>();

  constructor(config: ModelsConfig, env: Env) {
    for (const [id, route] of Object.entries(config.routes)) {
      const provider = config.providers[route.provider];
      if (!provider) throw new Error(`Route "${id}": neznámý provider "${route.provider}"`);

      const keyEnv = route.keyEnv ?? provider.keyEnv;
      const keyEnvName = keyEnv.find((name) => nonEmpty(env[name]) !== null) ?? null;
      const missingRequired = (provider.requiresEnv ?? []).filter(
        (name) => nonEmpty(env[name]) === null,
      );
      const baseTemplate =
        (provider.baseURLEnv ? nonEmpty(env[provider.baseURLEnv]) : null) ?? provider.baseURL;
      const baseURL = expandTemplate(baseTemplate, env);

      let unavailableReason: string | null = null;
      if (keyEnvName === null) unavailableReason = `chybí ${keyEnv.join(" / ")}`;
      else if (missingRequired.length > 0 || baseURL === null) {
        unavailableReason = `chybí ${missingRequired.join(", ")}`;
      }

      if (keyEnvName !== null) {
        const key = nonEmpty(env[keyEnvName]);
        if (key !== null) this.keys.set(id, key);
      }

      this.routes.set(id, {
        id,
        providerId: route.provider,
        kind: provider.kind,
        baseURL: baseURL ?? baseTemplate,
        model: (route.modelEnv ? nonEmpty(env[route.modelEnv]) : null) ?? route.model,
        structured: route.structured,
        reasoningEffort: route.reasoningEffort,
        timeoutMs: route.timeoutMs,
        keyEnvName,
        available: unavailableReason === null,
        unavailableReason,
        limits: route.limits ?? {},
        providerLimits: provider.limits,
        limitsSource: route.limitsSource ?? provider.limitsSource,
        pricing: route.pricing,
        stocksUse: route.stocksUse,
      });
    }
  }

  has(id: string): boolean {
    return this.routes.has(id);
  }

  get(id: string): ResolvedRoute {
    const route = this.routes.get(id);
    if (!route) throw new Error(`Neznámá LLM route "${id}"`);
    return route;
  }

  list(): ResolvedRoute[] {
    return [...this.routes.values()];
  }

  /** API klíč route – jen pro vytvoření klienta providera, nikdy do logu. */
  apiKey(id: string): string {
    const key = this.keys.get(id);
    if (!key) throw new Error(`Route "${id}" nemá nastavený API klíč`);
    return key;
  }

  /** Klíče kvót: vlastní limit route a případně sdílený limit providera (např. OpenRouter free). */
  quotaKeys(id: string): string[] {
    const route = this.get(id);
    return route.providerLimits ? [`route:${id}`, `provider:${route.providerId}`] : [`route:${id}`];
  }

  /** Limity pro QuotaManager, klíčované stejně jako quotaKeys(). */
  quotaLimits(): Map<string, Limits> {
    const limits = new Map<string, Limits>();
    for (const route of this.routes.values()) {
      limits.set(`route:${route.id}`, route.limits);
      if (route.providerLimits) limits.set(`provider:${route.providerId}`, route.providerLimits);
    }
    return limits;
  }
}
