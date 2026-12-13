import {
  generateText,
  NoObjectGeneratedError,
  NoOutputGeneratedError,
  Output,
  type LanguageModelUsage,
  type ModelMessage,
} from "ai";
import type { z } from "zod";
import type { Logger } from "../logger";
import { classifyError, shortMessage, type LlmCallStatus } from "./errors";
import { parseModelOutput } from "./json";
import { costUsd, estimateTokens } from "./pricing";
import { providerOptionsFor, type ModelFactory } from "./providers";
import type { QuotaManager } from "./quota";
import type { ResolvedRoute, RouteRegistry } from "./registry";

// ---------------------------------------------------------------------------------------
// Model router: projde řetěz routes agenta, přeskočí route bez klíče / s vyčerpanou kvótou,
// při 429/5xx/timeoutu přepne na další, při nevalidním JSON zkusí 1× opravu na téže route
// a pak teprve další route. Každý pokus vrací jako záznam pro llm_calls a loguje ho.
// ---------------------------------------------------------------------------------------

/** Jeden pokus o volání modelu – řádek tabulky llm_calls. */
export interface LlmCallRecord {
  agent: string;
  route: string;
  provider: string;
  model: string;
  status: LlmCallStatus;
  httpStatus: number | null;
  error: string | null;
  tokensIn: number | null;
  tokensOut: number | null;
  cachedTokens: number | null;
  latencyMs: number;
  costUsd: number;
  repair: boolean;
  createdAt: string;
}

export interface SkippedRoute {
  route: string;
  reason: string;
}

export interface AgentRequest<T> {
  agent: string;
  schema: z.ZodType<T>;
  /** Tolerantní úprava surového JSON před validací (synonyma, null místo objektu …). */
  normalize?: (raw: unknown) => unknown;
  /** Statická část (instrukce + profil) – jde první kvůli prompt cachingu. */
  system: string;
  /** Proměnná část (poptávka ohraničená tagy). */
  prompt: string;
  chain: readonly string[];
  /** Routes nebo ID modelů, které se nesmí použít (Critic / Second Judge na jiném modelu). */
  exclude?: readonly string[];
  temperature?: number;
  maxOutputTokens?: number;
  timeoutMs?: number;
  /** Absolutní čas (ms), po kterém router nečeká na uvolnění kvót. */
  deadline?: number;
  context?: { runId?: number | null; jobId?: number | null };
}

export interface AgentSuccess<T> {
  output: T;
  route: string;
  provider: string;
  model: string;
  repaired: boolean;
  /** Součty přes všechny pokusy včetně neúspěšných. */
  tokensIn: number;
  tokensOut: number;
  cachedTokens: number;
  costUsd: number;
  latencyMs: number;
  calls: LlmCallRecord[];
  skipped: SkippedRoute[];
  responseHeaders: Record<string, string>;
}

export class AllRoutesFailedError extends Error {
  constructor(
    readonly agent: string,
    readonly calls: LlmCallRecord[],
    readonly skipped: SkippedRoute[],
  ) {
    const tried = calls.map((call) => `${call.route}:${call.status}`).join(", ") || "žádný pokus";
    const skippedText = skipped.map((item) => `${item.route}:${item.reason}`).join(", ");
    super(
      `Agent ${agent}: žádná route neuspěla (${tried}${skippedText ? `; přeskočeno ${skippedText}` : ""})`,
    );
    this.name = "AllRoutesFailedError";
  }
}

export class LlmBudgetExceededError extends Error {
  constructor(
    readonly kind: "requests" | "cost",
    readonly calls: LlmCallRecord[],
  ) {
    super(
      kind === "requests"
        ? "Překročen denní limit počtu LLM volání (DAILY_LLM_REQUEST_BUDGET)"
        : "Překročen denní limit nákladů na LLM (DAILY_LLM_BUDGET_USD)",
    );
    this.name = "LlmBudgetExceededError";
  }
}

/** Denní pojistka: počet volání a náklady (dosypané z llm_calls). */
export interface DailyBudget {
  maxRequests: number;
  maxCostUsd: number;
  usedRequests: number;
  usedCostUsd: number;
}

export interface LlmRouterDeps {
  registry: RouteRegistry;
  quota: QuotaManager;
  modelFactory: ModelFactory;
  logger: Logger;
  budget?: DailyBudget;
  now?: () => number;
  sleep?: (ms: number) => Promise<void>;
  /** Nejdelší čekání na uvolnění minutových limitů v jednom kole. */
  maxWaitMs?: number;
  /** Kolikrát projít řetěz znovu po čekání na kvóty. */
  maxWaitRounds?: number;
}

type Attempt<T> =
  | { kind: "ok"; value: T; record: LlmCallRecord; headers: Record<string, string> }
  | { kind: "invalid"; text: string; issues: string; record: LlmCallRecord }
  | { kind: "error"; record: LlmCallRecord; retryAfterMs: number | null; disableRoute: boolean };

const DEFAULT_COOLDOWN_MS = 60_000;
const REPAIR_TEXT_LIMIT = 6_000;

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function usageNumbers(usage: LanguageModelUsage | undefined) {
  return {
    tokensIn: usage?.inputTokens ?? null,
    tokensOut: usage?.outputTokens ?? null,
    cachedTokens: usage?.inputTokenDetails?.cacheReadTokens ?? null,
  };
}

export class LlmRouter {
  readonly budget: DailyBudget;
  private readonly registry: RouteRegistry;
  private readonly quota: QuotaManager;
  private readonly modelFactory: ModelFactory;
  private readonly logger: Logger;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly maxWaitMs: number;
  private readonly maxWaitRounds: number;

  constructor(deps: LlmRouterDeps) {
    this.registry = deps.registry;
    this.quota = deps.quota;
    this.modelFactory = deps.modelFactory;
    this.logger = deps.logger;
    this.budget = deps.budget ?? {
      maxRequests: Number.POSITIVE_INFINITY,
      maxCostUsd: Number.POSITIVE_INFINITY,
      usedRequests: 0,
      usedCostUsd: 0,
    };
    this.now = deps.now ?? Date.now;
    this.sleep = deps.sleep ?? defaultSleep;
    this.maxWaitMs = deps.maxWaitMs ?? 70_000;
    this.maxWaitRounds = deps.maxWaitRounds ?? 2;
  }

  async run<T>(request: AgentRequest<T>): Promise<AgentSuccess<T>> {
    const startedAt = this.now();
    const calls: LlmCallRecord[] = [];
    const estimate =
      estimateTokens(request.system + request.prompt) +
      Math.min(request.maxOutputTokens ?? 2048, 1500);

    let skipped: SkippedRoute[] = [];
    for (let round = 0; round <= this.maxWaitRounds; round += 1) {
      skipped = [];
      let shortestWait: number | null = null;

      for (const routeId of request.chain) {
        const skipReason = this.skipReason(routeId, request.exclude);
        if (skipReason) {
          skipped.push({ route: routeId, reason: skipReason });
          continue;
        }
        const route = this.registry.get(routeId);
        const keys = this.registry.quotaKeys(route.id);
        const denial = this.quota.check(keys, estimate);
        if (denial) {
          skipped.push({ route: route.id, reason: `kvóta ${denial.reason}` });
          if (denial.retryAfterMs !== null) {
            shortestWait = Math.min(shortestWait ?? denial.retryAfterMs, denial.retryAfterMs);
          }
          continue;
        }

        const success = await this.tryRoute(route, keys, request, calls, estimate);
        if (success) {
          return this.summarize(request, route, success, calls, skipped, startedAt);
        }
      }

      const remaining = request.deadline === undefined ? Infinity : request.deadline - this.now();
      if (shortestWait === null || shortestWait > this.maxWaitMs || shortestWait > remaining) break;
      if (round === this.maxWaitRounds) break;
      this.logger.info(
        {
          agent: request.agent,
          wait_ms: shortestWait,
          round: round + 1,
          ...this.logContext(request),
        },
        "Všechny routes dočasně omezené – čekám na uvolnění kvóty",
      );
      await this.sleep(shortestWait + 250);
    }

    throw new AllRoutesFailedError(request.agent, calls, skipped);
  }

  private skipReason(routeId: string, exclude: readonly string[] | undefined): string | null {
    if (!this.registry.has(routeId)) return "neznámá route";
    const route = this.registry.get(routeId);
    if (exclude?.includes(route.id) || exclude?.includes(route.model)) return "vyloučeno";
    if (!route.available) return route.unavailableReason ?? "nedostupná";
    return null;
  }

  /** Jeden pokus + případná oprava JSON na téže route. Vrací null, když má router jít dál. */
  private async tryRoute<T>(
    route: ResolvedRoute,
    keys: string[],
    request: AgentRequest<T>,
    calls: LlmCallRecord[],
    estimate: number,
  ): Promise<{ value: T; repaired: boolean; headers: Record<string, string> } | null> {
    const messages: ModelMessage[] = [{ role: "user", content: request.prompt }];
    const first = await this.attempt(route, keys, request, messages, false, calls, estimate);
    if (first.kind === "ok") return { value: first.value, repaired: false, headers: first.headers };
    if (first.kind === "error") {
      this.handleError(route, keys, first);
      return null;
    }

    // Nevalidní JSON: jedna oprava na téže route (pokud ji kvóta pustí), pak další route
    if (this.quota.check(keys, estimate)) return null;
    const repairMessages: ModelMessage[] = [
      ...messages,
      { role: "assistant", content: first.text.slice(0, REPAIR_TEXT_LIMIT) || "(prázdná odpověď)" },
      {
        role: "user",
        content:
          `Your previous reply did not match the required JSON schema (${first.issues}). ` +
          "Reply again with ONLY the corrected JSON object - no markdown, no comments, no other text.",
      },
    ];
    const second = await this.attempt(route, keys, request, repairMessages, true, calls, estimate);
    if (second.kind === "ok")
      return { value: second.value, repaired: true, headers: second.headers };
    if (second.kind === "error") this.handleError(route, keys, second);
    return null;
  }

  private handleError(
    route: ResolvedRoute,
    keys: string[],
    attempt: Extract<Attempt<unknown>, { kind: "error" }>,
  ): void {
    if (attempt.record.status === "rate_limited") {
      const cooldownMs = attempt.retryAfterMs ?? DEFAULT_COOLDOWN_MS;
      for (const key of keys) this.quota.cooldown(key, cooldownMs);
    }
    if (attempt.disableRoute) {
      this.quota.disable(`route:${route.id}`, `HTTP ${attempt.record.httpStatus ?? "?"}`);
    }
  }

  private assertBudget(calls: LlmCallRecord[]): void {
    if (this.budget.usedRequests + 1 > this.budget.maxRequests) {
      throw new LlmBudgetExceededError("requests", calls);
    }
    if (this.budget.usedCostUsd > this.budget.maxCostUsd) {
      throw new LlmBudgetExceededError("cost", calls);
    }
  }

  private async attempt<T>(
    route: ResolvedRoute,
    keys: string[],
    request: AgentRequest<T>,
    messages: ModelMessage[],
    repair: boolean,
    calls: LlmCallRecord[],
    estimate: number,
  ): Promise<Attempt<T>> {
    this.assertBudget(calls);
    const started = this.now();
    const timeoutMs = route.timeoutMs ?? request.timeoutMs ?? 60_000;
    const common = {
      model: this.modelFactory(route),
      instructions: request.system,
      messages,
      temperature: request.temperature ?? 0.1,
      maxOutputTokens: request.maxOutputTokens ?? 2048,
      maxRetries: 0,
      abortSignal: AbortSignal.timeout(timeoutMs),
      providerOptions: providerOptionsFor(route),
    };

    let outcome: Attempt<T>;
    try {
      if (route.structured === "prompt") {
        const result = await generateText(common);
        const parsed = parseModelOutput(result.text, request.schema, request.normalize);
        const record = this.record(route, request, started, repair, {
          status: parsed.ok ? "ok" : "invalid_json",
          usage: result.usage,
          error: parsed.ok ? null : parsed.issues,
        });
        outcome = parsed.ok
          ? { kind: "ok", value: parsed.value, record, headers: result.response.headers ?? {} }
          : { kind: "invalid", text: result.text, issues: parsed.issues, record };
      } else {
        const result = await generateText({
          ...common,
          output: Output.object({ schema: request.schema }),
        });
        const record = this.record(route, request, started, repair, {
          status: "ok",
          usage: result.usage,
          error: null,
        });
        outcome = {
          kind: "ok",
          value: result.output as T,
          record,
          headers: result.response.headers ?? {},
        };
      }
    } catch (error) {
      if (NoObjectGeneratedError.isInstance(error) || NoOutputGeneratedError.isInstance(error)) {
        // SDK odpověď nepřijal – zkusíme tolerantní parsování (think bloky, ```json)
        const text = NoObjectGeneratedError.isInstance(error) ? (error.text ?? "") : "";
        const usage = NoObjectGeneratedError.isInstance(error) ? error.usage : undefined;
        const parsed = parseModelOutput(text, request.schema, request.normalize);
        const record = this.record(route, request, started, repair, {
          status: parsed.ok ? "ok" : "invalid_json",
          usage,
          error: parsed.ok ? null : parsed.issues,
        });
        outcome = parsed.ok
          ? { kind: "ok", value: parsed.value, record, headers: {} }
          : { kind: "invalid", text, issues: parsed.issues, record };
      } else {
        const classified = classifyError(error, this.now());
        const record = this.record(route, request, started, repair, {
          status: classified.status,
          usage: undefined,
          error: classified.message,
          httpStatus: classified.httpStatus,
        });
        outcome = {
          kind: "error",
          record,
          retryAfterMs: classified.retryAfterMs,
          disableRoute: classified.disableRoute,
        };
      }
    }

    calls.push(outcome.record);
    this.budget.usedRequests += 1;
    this.budget.usedCostUsd += outcome.record.costUsd;
    if (outcome.record.status !== "rate_limited") {
      const used = (outcome.record.tokensIn ?? 0) + (outcome.record.tokensOut ?? 0);
      this.quota.record(keys, used > 0 ? used : outcome.kind === "error" ? 0 : estimate);
    }
    this.log(request, outcome.record);
    return outcome;
  }

  private record(
    route: ResolvedRoute,
    request: AgentRequest<unknown>,
    started: number,
    repair: boolean,
    data: {
      status: LlmCallStatus;
      usage: LanguageModelUsage | undefined;
      error: string | null;
      httpStatus?: number | null;
    },
  ): LlmCallRecord {
    const usage = usageNumbers(data.usage);
    return {
      agent: request.agent,
      route: route.id,
      provider: route.providerId,
      model: route.model,
      status: data.status,
      httpStatus: data.httpStatus ?? null,
      error: data.error === null ? null : shortMessage(data.error),
      ...usage,
      latencyMs: Math.max(0, this.now() - started),
      costUsd: costUsd(route.pricing, usage.tokensIn, usage.tokensOut),
      repair,
      createdAt: new Date(this.now()).toISOString(),
    };
  }

  private logContext(request: AgentRequest<unknown>) {
    return { run_id: request.context?.runId ?? null, job_id: request.context?.jobId ?? null };
  }

  private log(request: AgentRequest<unknown>, record: LlmCallRecord): void {
    const payload = {
      agent: record.agent,
      route: record.route,
      provider: record.provider,
      model: record.model,
      status: record.status,
      http_status: record.httpStatus,
      latency_ms: record.latencyMs,
      tokens_in: record.tokensIn,
      tokens_out: record.tokensOut,
      cached_tokens: record.cachedTokens,
      repair: record.repair,
      error: record.error,
      ...this.logContext(request),
    };
    if (record.status === "ok") this.logger.info(payload, "LLM volání OK");
    else this.logger.warn(payload, "LLM volání selhalo");
  }

  private summarize<T>(
    request: AgentRequest<T>,
    route: ResolvedRoute,
    success: { value: T; repaired: boolean; headers: Record<string, string> },
    calls: LlmCallRecord[],
    skipped: SkippedRoute[],
    startedAt: number,
  ): AgentSuccess<T> {
    const sum = (pick: (call: LlmCallRecord) => number | null) =>
      calls.reduce((total, call) => total + (pick(call) ?? 0), 0);
    return {
      output: success.value,
      route: route.id,
      provider: route.providerId,
      model: route.model,
      repaired: success.repaired,
      tokensIn: sum((call) => call.tokensIn),
      tokensOut: sum((call) => call.tokensOut),
      cachedTokens: sum((call) => call.cachedTokens),
      costUsd: Math.round(sum((call) => call.costUsd) * 1_000_000) / 1_000_000,
      latencyMs: Math.max(0, this.now() - startedAt),
      calls,
      skipped,
      responseHeaders: success.headers,
    };
  }
}
