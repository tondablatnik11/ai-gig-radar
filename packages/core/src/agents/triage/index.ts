import type { ProfileData } from "../../schemas/profile";
import {
  detectPromptInjection,
  inputHash,
  loadPrompt,
  renderJobPosting,
  renderProfile,
  renderTemplate,
  type PostingInput,
} from "../prompt";
import { TriageOutputSchema, type RiskCode, type TriageOutput, type Verdict } from "./schema";

export * from "./schema";

/** Název agenta v config/agents.json, agent_runs a llm_calls. */
export const TRIAGE_AGENT = "triage";

/** Strop skóre, když poptávka obsahuje pokus o prompt injection. */
export const INJECTION_SCORE_CAP = 20;

export interface TriagePrompt {
  system: string;
  prompt: string;
  promptVersion: string;
  inputHash: string;
}

/** Statická část (instrukce + profil) do system, poptávka do user zprávy. */
export function buildTriagePrompt(job: PostingInput, profile: ProfileData): TriagePrompt {
  const template = loadPrompt(TRIAGE_AGENT);
  const system = renderTemplate(template.body, { PROFILE: renderProfile(profile) });
  const prompt = `${renderJobPosting(job)}\n\nReturn the JSON object for this posting now.`;
  return {
    system,
    prompt,
    promptVersion: template.promptVersion,
    inputHash: inputHash([template.promptVersion, system, prompt]),
  };
}

export const verdictForScore = (score: number): Verdict =>
  score >= 85 ? "strong" : score >= 50 ? "maybe" : "reject";

export interface FinalTriage extends TriageOutput {
  /** Skóre před zásahem kódu (pro audit, když se uplatnil strop). */
  model_score: number;
  injection_detected: boolean;
}

/**
 * Úprava výstupu modelu v kódu: seřazené hodiny, měna velkými písmeny, verdikt podle skóre
 * a strop skóre při prompt injection (zachycené heuristikou nebo modelem).
 */
export function finalizeTriage(
  output: TriageOutput,
  job: Pick<PostingInput, "title" | "description">,
): FinalTriage {
  const [min, likely, max] = [
    output.estimated_hours.min,
    output.estimated_hours.likely,
    output.estimated_hours.max,
  ].sort((a, b) => a - b) as [number, number, number];

  const heuristic = detectPromptInjection(`${job.title}\n${job.description}`);
  const flagged = output.risk_signals.some((signal) => signal.code === "prompt_injection");
  const injection = heuristic || flagged;
  const riskSignals = [...output.risk_signals];
  if (heuristic && !flagged) {
    riskSignals.push({
      code: "prompt_injection" satisfies RiskCode,
      note: "Text poptávky obsahuje instrukce pro AI.",
    });
  }

  const score = injection
    ? Math.min(output.triage_score, INJECTION_SCORE_CAP)
    : output.triage_score;
  const currency = output.budget.currency?.trim().toUpperCase() || null;
  return {
    ...output,
    language: output.language.trim().toLowerCase().slice(0, 2),
    budget: {
      ...output.budget,
      currency: currency && /^[A-Z]{3}$/.test(currency) ? currency : null,
    },
    estimated_hours: { min, likely, max },
    risk_signals: riskSignals,
    triage_score: score,
    verdict: verdictForScore(score),
    model_score: output.triage_score,
    injection_detected: injection,
  };
}

export { TriageOutputSchema };

const UNKNOWN_BUDGET = { type: "unknown", min: null, max: null, currency: null } as const;

/** Převod synonym typu rozpočtu, která modely občas vracejí, na hodnoty schématu. */
function normalizeBudgetType(value: unknown): "fixed" | "hourly" | "unknown" {
  const text = typeof value === "string" ? value.trim().toLowerCase() : "";
  if (/^(fixed|fix|fixed[ _-]?price|project|one[ _-]?off|pevn)/.test(text)) return "fixed";
  if (/^(hourly|hour|per[ _-]?hour|hodin)/.test(text)) return "hourly";
  return "unknown";
}

/**
 * Tolerantní úprava surového výstupu před Zod validací: `budget: null` nebo chybějící
 * rozpočet → unknown, synonyma typu rozpočtu, čísla jako řetězce. Šetří repair volání.
 */
export function normalizeTriageRaw(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return raw;
  const data = { ...(raw as Record<string, unknown>) };
  const budget = data.budget;
  if (!budget || typeof budget !== "object" || Array.isArray(budget)) {
    data.budget = { ...UNKNOWN_BUDGET };
    return data;
  }
  const source = budget as Record<string, unknown>;
  const toNumber = (value: unknown): number | null => {
    if (typeof value === "number" && Number.isFinite(value)) return value;
    if (typeof value === "string" && value.trim() !== "") {
      const parsed = Number(value.replace(/[\s\u00a0]/g, "").replace(",", "."));
      return Number.isFinite(parsed) ? parsed : null;
    }
    return null;
  };
  const min = toNumber(source.min);
  const max = toNumber(source.max);
  const type = min === null && max === null ? "unknown" : normalizeBudgetType(source.type);
  data.budget = {
    type,
    min: type === "unknown" ? null : min,
    max: type === "unknown" ? null : max,
    currency: type === "unknown" || typeof source.currency !== "string" ? null : source.currency,
  };
  return data;
}
