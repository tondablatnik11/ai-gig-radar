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
