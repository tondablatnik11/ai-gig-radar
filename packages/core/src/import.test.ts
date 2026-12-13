import { runInNewContext } from "node:vm";
import { describe, expect, it } from "vitest";
import {
  buildBookmarklet,
  IMPORT_PAYLOAD,
  IMPORT_READY,
  ImportFormSchema,
  importFormToJob,
  manualExternalId,
} from "./import";

const APP = "https://radar.example.com";

/** Spustí bookmarklet v izolovaném „okně“ cizí stránky a vrátí zachycené chování. */
function runBookmarklet(options: { popupBlocked?: boolean; selection?: string } = {}) {
  const listeners: Array<(event: unknown) => void> = [];
  const posted: Array<{ data: unknown; targetOrigin: string }> = [];
  const alerts: string[] = [];
  const popup = {
    postMessage: (data: unknown, targetOrigin: string) => posted.push({ data, targetOrigin }),
  };
  const opened: string[] = [];
  const window = {
    open: (url: string) => {
      opened.push(url);
      return options.popupBlocked ? null : popup;
    },
    getSelection: () => options.selection ?? "",
    addEventListener: (_type: string, fn: (event: unknown) => void) => listeners.push(fn),
    removeEventListener: (_type: string, fn: (event: unknown) => void) => {
      const index = listeners.indexOf(fn);
      if (index >= 0) listeners.splice(index, 1);
    },
  };
  const document = {
    title: "Hledáme vývojáře",
    body: { innerText: "Celý text stránky" },
    querySelector: () => null,
  };
  const code = decodeURIComponent(buildBookmarklet(`${APP}/jobs`).slice("javascript:".length));
  runInNewContext(code, {
    window,
    document,
    location: { href: "https://portal.example.org/job/1" },
    alert: (message: string) => alerts.push(message),
  });
  const dispatch = (event: unknown) => [...listeners].forEach((fn) => fn(event));
  return { opened, posted, alerts, popup, dispatch, listeners };
}

describe("bookmarklet", () => {
  it("otevře /import a data pošle až po READY ze správné origin a okna", () => {
    const run = runBookmarklet({ selection: "  Vybraný text poptávky  " });
    expect(run.opened).toEqual([`${APP}/import`]);
    expect(run.posted).toHaveLength(0);

    // Cizí origin, cizí okno nebo jiný typ zprávy → nic se neodešle
    run.dispatch({
      origin: "https://evil.example",
      source: run.popup,
      data: { type: IMPORT_READY },
    });
    run.dispatch({ origin: APP, source: {}, data: { type: IMPORT_READY } });
    run.dispatch({ origin: APP, source: run.popup, data: { type: "jiny" } });
    expect(run.posted).toHaveLength(0);

    run.dispatch({ origin: APP, source: run.popup, data: { type: IMPORT_READY } });
    expect(run.posted).toEqual([
      {
        data: {
          type: IMPORT_PAYLOAD,
          url: "https://portal.example.org/job/1",
          title: "Hledáme vývojáře",
          text: "Vybraný text poptávky",
        },
        targetOrigin: APP,
      },
    ]);
    // Posluchač se odregistruje – druhé READY už nic nepošle
    expect(run.listeners).toHaveLength(0);
  });

  it("bez výběru vezme text stránky; zablokované okno ohlásí", () => {
    const run = runBookmarklet();
    run.dispatch({ origin: APP, source: run.popup, data: { type: IMPORT_READY } });
    expect((run.posted[0]?.data as { text: string }).text).toBe("Celý text stránky");
    const blocked = runBookmarklet({ popupBlocked: true });
    expect(blocked.alerts).toHaveLength(1);
    expect(blocked.listeners).toHaveLength(0);
  });
});

describe("formulář importu", () => {
  const base = {
    url: "https://portal.example.org/job/1",
    title: "Automatizace faktur",
    description: "Potřebujeme napojit Fakturoid na Google Sheets a posílat souhrn e-mailem.",
    budgetMin: "8 000",
    budgetMax: "12000",
    currency: "CZK",
    budgetType: "fixed",
    language: "cs",
  };

  it("převede formulář na platnou NormalizedJob", () => {
    const form = ImportFormSchema.parse(base);
    const job = importFormToJob(form, new Date("2026-12-13T10:00:00Z"));
    expect(job).toMatchObject({
      url: base.url,
      budgetMin: 8000,
      budgetMax: 12000,
      currency: "CZK",
      budgetType: "fixed",
      language: "cs",
    });
    expect(job.externalId).toMatch(/^manual-[0-9a-f]{24}$/);
    expect(job.raw).toMatchObject({ portal: "manual", host: "portal.example.org" });
  });

  it("bez rozpočtu → unknown bez měny; auto jazyk → null; prázdná URL → ID z obsahu", () => {
    const form = ImportFormSchema.parse({
      ...base,
      url: "",
      budgetMin: "",
      budgetMax: "",
      language: "auto",
    });
    const job = importFormToJob(form, new Date());
    expect(job).toMatchObject({ url: null, currency: null, budgetType: "unknown", language: null });
    expect(manualExternalId(form)).toBe(job.externalId);
  });

  it("odmítne javascript: URL, obrácený rozpočet a krátký popis", () => {
    expect(ImportFormSchema.safeParse({ ...base, url: "javascript:alert(1)" }).success).toBe(false);
    expect(
      ImportFormSchema.safeParse({ ...base, budgetMin: "5000", budgetMax: "100" }).success,
    ).toBe(false);
    expect(ImportFormSchema.safeParse({ ...base, description: "krátké" }).success).toBe(false);
  });
});
