import {
  buildTriagePrompt,
  finalizeTriage,
  normalizeTriageRaw,
  TRIAGE_AGENT,
  TriageOutputSchema,
  type FinalTriage,
  type TriageOutput,
} from "../agents/triage";
import type { PostingInput } from "../agents/prompt";
import type { AgentConfig } from "../llm/config";
import type { AgentRequest, AgentSuccess } from "../llm/router";
import type { ProfileData } from "../schemas/profile";
import {
  computeAttractiveness,
  type AttractivenessResult,
  type BudgetInput,
} from "../scoring/attractiveness";

/** Minimální rozhraní routeru (v testech mock). */
export interface AgentRunner {
  run<T>(request: AgentRequest<T>): Promise<AgentSuccess<T>>;
}

export interface TriageJobResult {
  promptVersion: string;
  inputHash: string;
  llm: AgentSuccess<TriageOutput>;
  triage: FinalTriage;
  attractiveness: AttractivenessResult;
  /** Odkud je rozpočet: strukturovaná data zdroje, extrakce modelem, nebo nikde. */
  budgetSource: "source" | "llm" | "none";
}

/** Rozpočet ze zdroje má přednost; když chybí, vezme se, co model vyčetl z textu. */
export function resolveBudget(
  job: BudgetInput,
  triage: FinalTriage,
): { budget: BudgetInput; source: TriageJobResult["budgetSource"] } {
  const hasAmount = (min: number | null, max: number | null) => min !== null || max !== null;
  if (job.budgetType !== "unknown" && hasAmount(job.budgetMin, job.budgetMax)) {
    return { budget: job, source: "source" };
  }
  const llm = triage.budget;
  if (llm.type !== "unknown" && hasAmount(llm.min, llm.max) && llm.currency !== null) {
    const [min, max] =
      llm.min !== null && llm.max !== null && llm.min > llm.max
        ? [llm.max, llm.min]
        : [llm.min, llm.max];
    return {
      budget: { budgetMin: min, budgetMax: max, currency: llm.currency, budgetType: llm.type },
      source: "llm",
    };
  }
  return {
    budget: { budgetMin: null, budgetMax: null, currency: null, budgetType: "unknown" },
    source: "none",
  };
}

/** Sloučená triáž jedné poptávky: 1 LLM volání + deterministická atraktivita. */
export async function triageJob(
  job: PostingInput & { id?: number },
  deps: {
    runner: AgentRunner;
    profile: ProfileData;
    agent: AgentConfig;
    chain?: readonly string[];
    deadline?: number;
    runId?: number | null;
  },
): Promise<TriageJobResult> {
  const prompt = buildTriagePrompt(job, deps.profile);
  const llm = await deps.runner.run({
    agent: TRIAGE_AGENT,
    schema: TriageOutputSchema,
    normalize: normalizeTriageRaw,
    system: prompt.system,
    prompt: prompt.prompt,
    chain: deps.chain ?? deps.agent.chain,
    temperature: deps.agent.temperature,
    maxOutputTokens: deps.agent.maxOutputTokens,
    timeoutMs: deps.agent.timeoutMs,
    ...(deps.deadline === undefined ? {} : { deadline: deps.deadline }),
    context: { runId: deps.runId ?? null, jobId: job.id ?? null },
  });
  const triage = finalizeTriage(llm.output, job);
  const { budget, source } = resolveBudget(
    {
      budgetMin: job.budgetMin,
      budgetMax: job.budgetMax,
      currency: job.currency,
      budgetType: job.budgetType as BudgetInput["budgetType"],
    },
    triage,
  );
  const attractiveness = computeAttractiveness(
    budget,
    triage.estimated_hours.likely,
    deps.profile.economics,
  );
  return {
    promptVersion: prompt.promptVersion,
    inputHash: prompt.inputHash,
    llm,
    triage,
    attractiveness,
    budgetSource: source,
  };
}
