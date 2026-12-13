import { describe, expect, it } from "vitest";
import { formatBudget, formatDateTime } from "./format";
import { safeExternalUrl, safeRedirectPath } from "./url";

// Intl vkládá mezi číslo a měnu nezlomitelné mezery – pro porovnání je sjednotíme
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");

describe("safeRedirectPath", () => {
  it.each([
    ["/jobs", "/jobs"],
    ["/jobs/12?tab=history", "/jobs/12?tab=history"],
  ])("povolí relativní cestu %s", (input, expected) => {
    expect(safeRedirectPath(input)).toBe(expected);
  });

  it.each([
    [null],
    [""],
    ["https://evil.example"],
    ["//evil.example"],
    ["/\\evil.example"],
    ["jobs"],
    ["/jobs\r\nSet-Cookie: x=1"],
    ["javascript:alert(1)"],
  ])("odmítne %j a vrátí výchozí cestu", (input) => {
    expect(safeRedirectPath(input)).toBe("/jobs");
  });
});

describe("safeExternalUrl", () => {
  it("propustí http(s)", () => {
    expect(safeExternalUrl("https://example.com/a")).toBe("https://example.com/a");
  });

  it("zahodí jiné protokoly a nesmysly", () => {
    expect(safeExternalUrl("javascript:alert(1)")).toBeNull();
    expect(safeExternalUrl("data:text/html,x")).toBeNull();
    expect(safeExternalUrl("not a url")).toBeNull();
    expect(safeExternalUrl(null)).toBeNull();
  });
});

describe("formatBudget", () => {
  it("rozsah v CZK", () => {
    expect(plain(formatBudget(2500, 4000, "CZK", "fixed"))).toBe("2 500 Kč – 4 000 Kč");
  });

  it("hodinová sazba v USD", () => {
    expect(plain(formatBudget(25, 40, "USD", "hourly"))).toBe("25 US$ – 40 US$ / h");
  });

  it("jedna částka, od a do", () => {
    expect(plain(formatBudget(800, 800, "CZK", "fixed"))).toBe("800 Kč");
    expect(plain(formatBudget(500, null, "EUR", "fixed"))).toBe("od 500 €");
    expect(plain(formatBudget(null, 120, "USD", "fixed"))).toBe("do 120 US$");
  });

  it("bez rozpočtu nebo měny", () => {
    expect(formatBudget(null, null, null, "unknown")).toBe("neuvedeno");
    expect(formatBudget(100, 200, null, "fixed")).toBe("neuvedeno");
  });
});

describe("formatDateTime", () => {
  it("zobrazí čas v pražském pásmu", () => {
    expect(plain(formatDateTime("2026-12-13T12:00:00Z"))).toBe("13. 12. 2026 13:00");
  });

  it("neplatné nebo chybějící datum", () => {
    expect(formatDateTime(null)).toBe("–");
    expect(formatDateTime("nesmysl")).toBe("–");
  });
});
