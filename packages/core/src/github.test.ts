import { describe, expect, it } from "vitest";
import { deriveStages, dispatchRadarWorkflow, getLatestRadarRun, nextScheduledRun } from "./github";

describe("dispatchRadarWorkflow", () => {
  it("pošle POST na workflow_dispatch s ref a inputs", async () => {
    const calls: Array<{ url: string; init: RequestInit | undefined }> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), init });
      return new Response(null, { status: 204 });
    }) as typeof fetch;
    const result = await dispatchRadarWorkflow({
      token: "github_pat_test_token_123456",
      repository: "owner/ai-gig-radar",
      ref: "main",
      inputs: { trigger: "ui" },
      fetchImpl,
    });
    expect(result).toEqual({ ok: true });
    expect(calls[0]?.url).toBe(
      "https://api.github.com/repos/owner/ai-gig-radar/actions/workflows/radar.yml/dispatches",
    );
    expect(calls[0]?.init?.method).toBe("POST");
    expect(JSON.parse(String(calls[0]?.init?.body))).toEqual({
      ref: "main",
      inputs: { trigger: "ui" },
    });
    expect((calls[0]?.init?.headers as Record<string, string>).authorization).toBe(
      "Bearer github_pat_test_token_123456",
    );
  });

  it("mapuje chyby na důvody", async () => {
    const respond = (status: number) =>
      (async () => new Response(null, { status })) as unknown as typeof fetch;
    const base = { token: "x".repeat(30), repository: "o/r", ref: "main" };
    expect(await dispatchRadarWorkflow({ ...base, fetchImpl: respond(401) })).toMatchObject({
      reason: "unauthorized",
    });
    expect(await dispatchRadarWorkflow({ ...base, fetchImpl: respond(404) })).toMatchObject({
      reason: "not_found",
    });
    expect(await dispatchRadarWorkflow({ ...base, fetchImpl: respond(422) })).toMatchObject({
      reason: "invalid",
    });
    const failing = (async () => {
      throw new Error("offline");
    }) as unknown as typeof fetch;
    expect(await dispatchRadarWorkflow({ ...base, fetchImpl: failing })).toEqual({
      ok: false,
      status: null,
      reason: "network",
    });
  });
});

describe("stav běhu radaru", () => {
  const step = (name: string, status: string, conclusion: string | null = null) => ({
    name,
    status,
    conclusion,
  });

  it("fáze podle kroků: příprava hotová, sběr běží", () => {
    const stages = deriveStages(
      [
        step("Set up job", "completed", "success"),
        step("Kontrola secrets", "completed", "success"),
        step("Run actions/checkout@abc", "completed", "success"),
        step("Run pnpm install --frozen-lockfile", "completed", "success"),
        step("Sběr poptávek", "in_progress"),
        step("AI triáž", "queued"),
        step("Telegram upozornění", "queued"),
      ],
      "in_progress",
    );
    expect(stages).toEqual([
      { key: "prepare", state: "done" },
      { key: "fetch", state: "running" },
      { key: "triage", state: "pending" },
      { key: "notify", state: "pending" },
    ]);
  });

  it("běh ve frontě bez kroků ukáže přípravu jako probíhající; chyba triáže = failed", () => {
    expect(deriveStages([], "queued")[0]).toEqual({ key: "prepare", state: "running" });
    const failed = deriveStages(
      [
        step("Run pnpm install", "completed", "success"),
        step("Sběr poptávek", "completed", "success"),
        step("AI triáž", "completed", "failure"),
        step("Telegram upozornění", "completed", "success"),
      ],
      "completed",
    );
    expect(failed.map((s) => s.state)).toEqual(["done", "done", "failed", "done"]);
  });

  it("načte poslední běh a jeho kroky", async () => {
    const fetchImpl = (async (input: string | URL | Request) => {
      const url = String(input);
      if (url.includes("/workflows/radar.yml/runs")) {
        return Response.json({
          workflow_runs: [
            {
              id: 9,
              status: "completed",
              conclusion: "success",
              event: "workflow_dispatch",
              created_at: "2026-12-13T20:19:10Z",
              updated_at: "2026-12-13T20:19:59Z",
              html_url: "https://github.com/o/r/actions/runs/9",
            },
          ],
        });
      }
      if (url.endsWith("/runs/9/jobs")) {
        return Response.json({
          jobs: [{ steps: [step("Sběr poptávek", "completed", "success")] }],
        });
      }
      return new Response(null, { status: 404 });
    }) as typeof fetch;
    const result = await getLatestRadarRun({ token: "t".repeat(30), repository: "o/r", fetchImpl });
    expect(result).toMatchObject({
      ok: true,
      run: { id: 9, conclusion: "success", htmlUrl: "https://github.com/o/r/actions/runs/9" },
    });
    const denied = (async () => new Response(null, { status: 403 })) as unknown as typeof fetch;
    expect(
      await getLatestRadarRun({ token: "t".repeat(30), repository: "o/r", fetchImpl: denied }),
    ).toEqual({ ok: false, reason: "unauthorized" });
  });

  it("příští plánovaný běh v minutě 17", () => {
    expect(nextScheduledRun(new Date("2026-12-13T20:05:00Z")).toISOString()).toBe(
      "2026-12-13T20:17:00.000Z",
    );
    expect(nextScheduledRun(new Date("2026-12-13T20:17:00Z")).toISOString()).toBe(
      "2026-12-13T21:17:00.000Z",
    );
  });
});
