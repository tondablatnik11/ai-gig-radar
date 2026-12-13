/**
 * Ověří každou LLM route reálným requestem a zjistí skutečné limity pro vaše klíče.
 *
 *   pnpm llm:probe                         všechny routes s klíčem
 *   pnpm llm:probe --routes=groq_oss,gemini_lite
 *
 * U každé route zkusí reprezentativní schéma (pole objektů, nullable i volitelné pole)
 * postupně v režimech native (strict JSON schema) → json_mode → prompt a doporučí první,
 * který projde. Vypíše hlavičky x-ratelimit-*, kontextové okno z /models a latenci.
 * Výsledek uloží do eval-results/probe-<datum>.json (bez klíčů a bez obsahu odpovědí).
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { createGoogleGenerativeAI } from "@ai-sdk/google";
import { createOpenAICompatible } from "@ai-sdk/openai-compatible";
import { APICallError, generateText, NoObjectGeneratedError, Output, type LanguageModel } from "ai";
import { z } from "zod";
import { createServiceClient, insertLlmCalls, loadTodayLlmUsage } from "@gig-radar/core/db";
import { ServerEnvSchema, parseEnv } from "@gig-radar/core/env";
import {
  classifyError,
  loadLlmConfig,
  parseModelOutput,
  providerOptionsFor,
  RouteRegistry,
  type LlmCallRecord,
  type ResolvedRoute,
  type StructuredMode,
} from "@gig-radar/core/llm";
import { createLogger } from "@gig-radar/core/logger";
import { loadLocalEnv, REPO_ROOT } from "./lib/local-env";

loadLocalEnv();
const log = createLogger("llm-probe");

/** Reprezentativní schéma: pole objektů, nullable pole a jedno volitelné pole. */
const ProbeSchema = z.object({
  ok: z.boolean(),
  language: z.string(),
  items: z
    .array(z.object({ name: z.string(), hours: z.number(), note: z.string().nullable() }))
    .min(2)
    .max(4),
  currency: z.string().nullable(),
  comment: z.string().optional(),
});

const PROBE_SYSTEM =
  "You are a JSON API. Reply with ONLY one JSON object: " +
  '{"ok":true,"language":"cs","items":[{"name":"...","hours":1,"note":null}],"currency":null}. ' +
  '"comment" is optional. No markdown, no other text.';
const PROBE_PROMPT =
  "Split this job into 2-3 work items with hour estimates: Překlad 3 000 slov z angličtiny do češtiny a korektura. Budget unknown.";

interface ModeResult {
  mode: StructuredMode;
  status: LlmCallRecord["status"];
  httpStatus: number | null;
  latencyMs: number;
  error: string | null;
}

interface ProbeRow {
  route: string;
  provider: string;
  model: string;
  configuredMode: StructuredMode;
  available: boolean;
  unavailableReason: string | null;
  modes: ModeResult[];
  recommendedMode: StructuredMode | null;
  latencyMs: number | null;
  contextWindow: number | null;
  rateLimitHeaders: Record<string, string>;
}

function buildModel(route: ResolvedRoute, apiKey: string, strict: boolean): LanguageModel {
  if (route.kind === "google")
    return createGoogleGenerativeAI({ apiKey, baseURL: route.baseURL })(route.model);
  return createOpenAICompatible({
    name: route.providerId,
    baseURL: route.baseURL,
    apiKey,
    supportsStructuredOutputs: strict,
    includeUsage: true,
  })(route.model);
}

const pickRateHeaders = (headers: Record<string, string> | undefined) =>
  Object.fromEntries(
    Object.entries(headers ?? {}).filter(([key]) => /ratelimit|retry-after/i.test(key)),
  );

async function probeMode(
  route: ResolvedRoute,
  apiKey: string,
  mode: StructuredMode,
): Promise<{ result: ModeResult; headers: Record<string, string>; call: LlmCallRecord }> {
  const started = Date.now();
  const base = {
    instructions: PROBE_SYSTEM,
    prompt: PROBE_PROMPT,
    temperature: 0,
    maxOutputTokens: 1500,
    maxRetries: 0,
    abortSignal: AbortSignal.timeout(route.timeoutMs ?? 60_000),
  };
  const reasoning = providerOptionsFor(route);
  let status: LlmCallRecord["status"] = "ok";
  let httpStatus: number | null = null;
  let error: string | null = null;
  let headers: Record<string, string> = {};
  let tokensIn: number | null = null;
  let tokensOut: number | null = null;
  try {
    if (mode === "prompt") {
      const result = await generateText({
        ...base,
        model: buildModel(route, apiKey, false),
        providerOptions: reasoning,
      });
      headers = result.response.headers ?? {};
      tokensIn = result.usage.inputTokens ?? null;
      tokensOut = result.usage.outputTokens ?? null;
      const parsed = parseModelOutput(result.text, ProbeSchema);
      if (!parsed.ok) {
        status = "invalid_json";
        error = parsed.issues;
      }
    } else {
      const providerOptions: Record<string, Record<string, string | boolean>> | undefined =
        route.kind === "google"
          ? { google: { structuredOutputs: mode === "native" } }
          : mode === "native"
            ? { openaiCompatible: { ...reasoning?.openaiCompatible, strictJsonSchema: true } }
            : reasoning;
      const result = await generateText({
        ...base,
        model: buildModel(route, apiKey, mode === "native"),
        output: Output.object({ schema: ProbeSchema }),
        providerOptions,
      });
      headers = result.response.headers ?? {};
      tokensIn = result.usage.inputTokens ?? null;
      tokensOut = result.usage.outputTokens ?? null;
    }
  } catch (caught) {
    if (NoObjectGeneratedError.isInstance(caught)) {
      status = "invalid_json";
      error = "odpověď neodpovídá schématu";
      tokensIn = caught.usage?.inputTokens ?? null;
      tokensOut = caught.usage?.outputTokens ?? null;
    } else {
      const classified = classifyError(caught);
      status = classified.status;
      httpStatus = classified.httpStatus;
      error = classified.message;
      if (APICallError.isInstance(caught)) headers = caught.responseHeaders ?? {};
    }
  }
  const latencyMs = Date.now() - started;
  return {
    result: { mode, status, httpStatus, latencyMs, error },
    headers: pickRateHeaders(headers),
    call: {
      agent: "probe",
      route: route.id,
      provider: route.providerId,
      model: route.model,
      status,
      httpStatus,
      error,
      tokensIn,
      tokensOut,
      cachedTokens: null,
      latencyMs,
      costUsd: 0,
      repair: false,
      createdAt: new Date().toISOString(),
    },
  };
}

/** Kontextové okno z /models (Groq, Mistral, OpenRouter, Gemini …), když ho provider vrací. */
async function contextWindow(route: ResolvedRoute, apiKey: string): Promise<number | null> {
  try {
    if (route.kind === "google") {
      const response = await fetch(`${route.baseURL}/models/${route.model}`, {
        headers: { "x-goog-api-key": apiKey },
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) return null;
      const body = (await response.json()) as { inputTokenLimit?: number };
      return body.inputTokenLimit ?? null;
    }
    const response = await fetch(`${route.baseURL.replace(/\/$/, "")}/models`, {
      headers: { authorization: `Bearer ${apiKey}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!response.ok) return null;
    const body = (await response.json()) as { data?: Array<Record<string, unknown>> };
    const entry = body.data?.find((model) => model.id === route.model);
    if (!entry) return null;
    for (const key of [
      "context_window",
      "context_length",
      "max_context_length",
      "max_model_len",
      "max_input_tokens",
    ]) {
      const value = entry[key];
      if (typeof value === "number") return value;
    }
    return null;
  } catch {
    return null;
  }
}

async function probeRoute(
  route: ResolvedRoute,
  registry: RouteRegistry,
  calls: LlmCallRecord[],
): Promise<ProbeRow> {
  const row: ProbeRow = {
    route: route.id,
    provider: route.providerId,
    model: route.model,
    configuredMode: route.structured,
    available: route.available,
    unavailableReason: route.unavailableReason,
    modes: [],
    recommendedMode: null,
    latencyMs: null,
    contextWindow: null,
    rateLimitHeaders: {},
  };
  if (!route.available) return row;
  const apiKey = registry.apiKey(route.id);
  for (const mode of ["native", "json_mode", "prompt"] as const) {
    const { result, headers, call } = await probeMode(route, apiKey, mode);
    row.modes.push(result);
    calls.push(call);
    if (Object.keys(headers).length > 0) row.rateLimitHeaders = headers;
    log.info(
      {
        route: route.id,
        mode,
        status: result.status,
        http_status: result.httpStatus,
        latency_ms: result.latencyMs,
      },
      "Probe",
    );
    if (result.status === "ok") {
      row.recommendedMode = mode;
      row.latencyMs = result.latencyMs;
      break;
    }
    // Bez kvóty / s neplatným klíčem nemá smysl zkoušet další režimy
    if (result.status === "rate_limited" || result.httpStatus === 401 || result.httpStatus === 403)
      break;
  }
  row.contextWindow = await contextWindow(route, apiKey);
  return row;
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { routes: { type: "string" } } });
  const { models } = loadLlmConfig();
  const registry = new RouteRegistry(models, process.env);
  const wanted = values.routes
    ?.split(",")
    .map((value) => value.trim())
    .filter(Boolean);
  const routes = registry.list().filter((route) => !wanted || wanted.includes(route.id));

  // Routes různých providerů paralelně, v rámci providera postupně (sdílené limity)
  const byProvider = new Map<string, ResolvedRoute[]>();
  for (const route of routes)
    byProvider.set(route.providerId, [...(byProvider.get(route.providerId) ?? []), route]);
  const calls: LlmCallRecord[] = [];
  const rows = (
    await Promise.all(
      [...byProvider.values()].map(async (group) => {
        const result: ProbeRow[] = [];
        for (const route of group) result.push(await probeRoute(route, registry, calls));
        return result;
      }),
    )
  ).flat();

  console.log("\nLLM probe – " + new Date().toISOString());
  console.table(
    rows.map((row) => ({
      route: row.route,
      model: row.model.length > 34 ? `${row.model.slice(0, 33)}…` : row.model,
      klíč: row.available ? "ano" : (row.unavailableReason ?? "ne"),
      režimy: row.modes
        .map(
          (mode) => `${mode.mode}:${mode.status}${mode.httpStatus ? `(${mode.httpStatus})` : ""}`,
        )
        .join(" "),
      doporučeno: row.recommendedMode ?? "-",
      konfigurace: row.configuredMode,
      "latence ms": row.latencyMs ?? "-",
      kontext: row.contextWindow ?? "-",
    })),
  );
  const headerRows = rows.filter((row) => Object.keys(row.rateLimitHeaders).length > 0);
  for (const row of headerRows) {
    console.log(
      `\n${row.route}: ${Object.entries(row.rateLimitHeaders)
        .map(([k, v]) => `${k}=${v}`)
        .join(", ")}`,
    );
  }

  const dir = join(REPO_ROOT, "eval-results");
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `probe-${new Date().toISOString().slice(0, 10)}.json`);
  writeFileSync(
    file,
    `${JSON.stringify({ createdAt: new Date().toISOString(), rows }, null, 2)}\n`,
  );
  console.log(`\nUloženo: ${file}`);

  // Volání se započítají do denních kvót (llm_calls), pokud je k dispozici DB
  try {
    const env = parseEnv(ServerEnvSchema);
    const db = createServiceClient(env);
    if (calls.length > 0) await insertLlmCalls(db, calls, { runId: null, agentRunId: null });
    const today = await loadTodayLlmUsage(db);
    console.log(`LLM volání dnes celkem: ${today.requests}`);
  } catch (error) {
    log.warn(
      { err: error instanceof Error ? error.message : String(error) },
      "Volání probe se neuložila do DB",
    );
  }
}

main().catch((error: unknown) => {
  log.fatal({ err: error instanceof Error ? error.message : String(error) }, "Probe selhal");
  process.exit(1);
});
