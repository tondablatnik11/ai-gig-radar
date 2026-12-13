import { describe, expect, it } from "vitest";
import { dispatchRadarWorkflow } from "./github";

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
