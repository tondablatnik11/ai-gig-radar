import { describe, expect, it } from "vitest";
import type { AlertCandidateRow } from "../db/notifications";
import { formatJobAlert, isAlertWorthy, sortAlerts } from "./alerts";
import { escapeHtml, sendTelegramMessage } from "./telegram";

const job = (patch: Partial<AlertCandidateRow> = {}): AlertCandidateRow => ({
  id: 7,
  title: "Napojení <Fakturoid> & Sheets",
  url: "https://webtrh.cz/poptavka/napojeni/",
  final_score: null,
  triage_score: 96,
  attractiveness: "high",
  risk_level: "low",
  effective_hourly_rate_czk: 1250.4,
  budget_min: 10000,
  budget_max: 15000,
  currency: "CZK",
  budget_type: "fixed",
  priority_score: null,
  fetched_at: "2026-12-13T10:00:00Z",
  source_name: "Webtrh.cz – poptávky",
  hours_likely: 10,
  ...patch,
});

describe("pravidla upozornění", () => {
  it("skóre ≥ práh, atraktivita ≥ ok, riziko ≠ high", () => {
    expect(isAlertWorthy(job(), 95)).toBe(true);
    expect(isAlertWorthy(job({ triage_score: 94 }), 95)).toBe(false);
    expect(isAlertWorthy(job({ attractiveness: "low" }), 95)).toBe(false);
    expect(isAlertWorthy(job({ attractiveness: "unknown" }), 95)).toBe(false);
    expect(isAlertWorthy(job({ risk_level: "high" }), 95)).toBe(false);
    expect(isAlertWorthy(job({ risk_level: null }), 95)).toBe(true);
  });

  it("finální skóre má přednost před triáží", () => {
    expect(isAlertWorthy(job({ final_score: 80, triage_score: 99 }), 95)).toBe(false);
    expect(isAlertWorthy(job({ final_score: 97, triage_score: 70 }), 95)).toBe(true);
  });

  it("řazení: prioritní skóre, pak skóre, pak id", () => {
    const sorted = sortAlerts([
      job({ id: 1, triage_score: 96 }),
      job({ id: 2, triage_score: 99 }),
      job({ id: 3, triage_score: 95, priority_score: 80 }),
    ]);
    expect(sorted.map((item) => item.id)).toEqual([3, 2, 1]);
  });
});

describe("text zprávy", () => {
  it("escapuje HTML a obsahuje skóre, zdroj, rozpočet, hodiny, sazbu a odkazy", () => {
    const text = formatJobAlert(job(), "https://radar.example.com/");
    expect(text).toContain("<b>Napojení &lt;Fakturoid&gt; &amp; Sheets</b>");
    expect(text).toContain("triáž <b>96</b>/100 · Webtrh.cz – poptávky");
    expect(text).toMatch(/Rozpočet: 10\s000\sKč – 15\s000\sKč/);
    expect(text).toMatch(/odhad 10 h · sazba 1\s250 Kč\/h · atraktivita vysoká/);
    expect(text).toContain('<a href="https://radar.example.com/jobs/7">Detail v aplikaci</a>');
    expect(text).toContain('<a href="https://webtrh.cz/poptavka/napojeni/">Původní poptávka</a>');
  });

  it("escapeHtml", () => {
    expect(escapeHtml(`a<b>&"c"`)).toBe(`a&lt;b&gt;&amp;"c"`);
  });
});

describe("sendTelegramMessage", () => {
  it("pošle sendMessage s HTML a chat_id", async () => {
    const calls: Array<{ url: string; body: unknown }> = [];
    const fetchImpl = (async (input: string | URL | Request, init?: RequestInit) => {
      calls.push({ url: String(input), body: JSON.parse(String(init?.body)) });
      return Response.json({ ok: true });
    }) as typeof fetch;
    const result = await sendTelegramMessage(
      { token: "123:ABC", chatId: "42", fetchImpl },
      "<b>ahoj</b>",
    );
    expect(result).toEqual({ ok: true });
    expect(calls[0]?.url).toBe("https://api.telegram.org/bot123:ABC/sendMessage");
    expect(calls[0]?.body).toMatchObject({
      chat_id: "42",
      text: "<b>ahoj</b>",
      parse_mode: "HTML",
    });
  });

  it("chyby vrací bez tokenu", async () => {
    const rejected = (async () =>
      Response.json(
        { ok: false, description: "Bad Request: chat not found" },
        { status: 400 },
      )) as unknown as typeof fetch;
    expect(
      await sendTelegramMessage({ token: "123:SECRET", chatId: "1", fetchImpl: rejected }, "x"),
    ).toEqual({
      ok: false,
      status: 400,
      error: "Bad Request: chat not found",
    });
    const offline = (async () => {
      throw new TypeError("fetch failed for https://api.telegram.org/bot123:SECRET/sendMessage");
    }) as unknown as typeof fetch;
    const result = await sendTelegramMessage(
      { token: "123:SECRET", chatId: "1", fetchImpl: offline },
      "x",
    );
    expect(JSON.stringify(result)).not.toContain("SECRET");
  });
});
