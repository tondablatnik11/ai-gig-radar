// Spuštění workflow radar.yml přes GitHub REST API (workflow_dispatch) – tlačítko „Spustit teď“.

export const RADAR_WORKFLOW = "radar.yml";

export interface DispatchOptions {
  token: string;
  /** owner/repo */
  repository: string;
  ref: string;
  inputs?: Record<string, string>;
  fetchImpl?: typeof fetch;
}

export type DispatchResult =
  | { ok: true }
  | {
      ok: false;
      status: number | null;
      reason: "unauthorized" | "not_found" | "invalid" | "http" | "network";
    };

export async function dispatchRadarWorkflow(options: DispatchOptions): Promise<DispatchResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const url = `https://api.github.com/repos/${options.repository}/actions/workflows/${RADAR_WORKFLOW}/dispatches`;
  let response: Response;
  try {
    response = await fetchImpl(url, {
      method: "POST",
      headers: {
        accept: "application/vnd.github+json",
        authorization: `Bearer ${options.token}`,
        "x-github-api-version": "2022-11-28",
        "content-type": "application/json",
        "user-agent": "ai-gig-radar",
      },
      body: JSON.stringify({ ref: options.ref, inputs: options.inputs ?? {} }),
      signal: AbortSignal.timeout(15_000),
    });
  } catch {
    return { ok: false, status: null, reason: "network" };
  }
  if (response.ok) return { ok: true };
  const reason =
    response.status === 401 || response.status === 403
      ? "unauthorized"
      : response.status === 404
        ? "not_found"
        : response.status === 422
          ? "invalid"
          : "http";
  return { ok: false, status: response.status, reason };
}

// ---------------------------------------------------------------------------------------
// Stav posledního běhu radar.yml pro panel „Běh radaru“ (polling z UI).
// ---------------------------------------------------------------------------------------

export type StageKey = "prepare" | "fetch" | "triage" | "notify";
export type StageState = "pending" | "running" | "done" | "failed" | "skipped";

export interface RunStage {
  key: StageKey;
  state: StageState;
}

export interface RadarRunStatus {
  id: number;
  /** queued | in_progress | completed (GitHub) */
  status: string;
  /** success | failure | cancelled | … – jen u dokončeného běhu */
  conclusion: string | null;
  event: string;
  createdAt: string;
  updatedAt: string;
  htmlUrl: string;
  stages: RunStage[];
}

/** Názvy kroků v radar.yml → fáze běhu; kroky před sběrem jsou příprava prostředí. */
const STEP_STAGE: Record<string, StageKey> = {
  "Sběr poptávek": "fetch",
  "AI triáž": "triage",
  "Telegram upozornění": "notify",
};
const STAGE_ORDER: StageKey[] = ["prepare", "fetch", "triage", "notify"];

interface GithubStep {
  name: string;
  status: string;
  conclusion: string | null;
}

function stepState(step: GithubStep): StageState {
  if (step.status === "in_progress") return "running";
  if (step.status !== "completed") return "pending";
  if (step.conclusion === "success") return "done";
  if (step.conclusion === "skipped") return "skipped";
  return "failed";
}

/** Sloučí kroky jobu do čtyř fází (příprava = všechny kroky před sběrem). */
export function deriveStages(steps: GithubStep[], runStatus: string): RunStage[] {
  const grouped = new Map<StageKey, StageState[]>(STAGE_ORDER.map((key) => [key, []]));
  for (const step of steps) {
    // „Set up job“ / „Complete job“ a post-kroky nejsou zajímavé
    if (/^(Set up job|Complete job|Post )/.test(step.name)) continue;
    grouped.get(STEP_STAGE[step.name] ?? "prepare")?.push(stepState(step));
  }
  return STAGE_ORDER.map((key) => {
    const states = grouped.get(key) ?? [];
    let state: StageState;
    if (states.includes("failed")) state = "failed";
    else if (states.includes("running")) state = "running";
    else if (states.length > 0 && states.every((s) => s === "skipped")) state = "skipped";
    else if (states.length > 0 && states.every((s) => s === "done" || s === "skipped"))
      state = "done";
    else if (states.some((s) => s === "done") && key === "prepare") state = "running";
    else state = "pending";
    // Běh čeká ve frontě – přípravu ukážeme jako probíhající, ať je vidět, že se něco děje
    if (key === "prepare" && state === "pending" && runStatus !== "completed") state = "running";
    return { key, state };
  });
}

export type RunStatusResult =
  | { ok: true; run: RadarRunStatus | null }
  | { ok: false; reason: "unauthorized" | "not_found" | "http" | "network" };

async function githubGet(url: string, token: string, fetchImpl: typeof fetch): Promise<Response> {
  return fetchImpl(url, {
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${token}`,
      "x-github-api-version": "2022-11-28",
      "user-agent": "ai-gig-radar",
    },
    signal: AbortSignal.timeout(10_000),
    cache: "no-store",
  });
}

function failure(status: number): RunStatusResult {
  return {
    ok: false,
    reason:
      status === 401 || status === 403 ? "unauthorized" : status === 404 ? "not_found" : "http",
  };
}

/** Poslední běh radar.yml včetně fází (2 požadavky na GitHub API). */
export async function getLatestRadarRun(
  options: Omit<DispatchOptions, "ref" | "inputs">,
): Promise<RunStatusResult> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const base = `https://api.github.com/repos/${options.repository}/actions`;
  try {
    const runsResponse = await githubGet(
      `${base}/workflows/${RADAR_WORKFLOW}/runs?per_page=1`,
      options.token,
      fetchImpl,
    );
    if (!runsResponse.ok) return failure(runsResponse.status);
    const runs = (await runsResponse.json()) as {
      workflow_runs?: Array<{
        id: number;
        status: string;
        conclusion: string | null;
        event: string;
        created_at: string;
        updated_at: string;
        html_url: string;
      }>;
    };
    const run = runs.workflow_runs?.[0];
    if (!run) return { ok: true, run: null };

    const jobsResponse = await githubGet(`${base}/runs/${run.id}/jobs`, options.token, fetchImpl);
    if (!jobsResponse.ok) return failure(jobsResponse.status);
    const jobs = (await jobsResponse.json()) as { jobs?: Array<{ steps?: GithubStep[] }> };
    const steps = jobs.jobs?.[0]?.steps ?? [];
    return {
      ok: true,
      run: {
        id: run.id,
        status: run.status,
        conclusion: run.conclusion,
        event: run.event,
        createdAt: run.created_at,
        updatedAt: run.updated_at,
        htmlUrl: run.html_url,
        stages: deriveStages(steps, run.status),
      },
    };
  } catch {
    return { ok: false, reason: "network" };
  }
}

/** Příští plánovaný běh (cron „17 * * * *“). */
export function nextScheduledRun(now: Date, minute = 17): Date {
  const next = new Date(now);
  next.setUTCSeconds(0, 0);
  next.setUTCMinutes(minute);
  if (next.getTime() <= now.getTime()) next.setUTCHours(next.getUTCHours() + 1);
  return next;
}
