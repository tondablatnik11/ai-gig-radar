import { describe, expect, it } from "vitest";
import { formatProspectSummary } from "./prospects";

describe("formatProspectSummary", () => {
  const items = Array.from({ length: 12 }, (_, index) => ({
    id: index + 1,
    name: `Podnik <${index + 1}>`,
    municipality: "Cheb",
    score: 99 - index,
    topFinding: "Web není pro mobil.",
  }));

  it("vypíše nejvýš 10 podniků a zbytek shrne", () => {
    const text = formatProspectSummary(items, "https://app.example/");
    expect(text).toContain("12 nových");
    expect(text.match(/\/prospects\/\d+/g)).toHaveLength(10);
    expect(text).toContain("+2 další");
    expect(text).toContain("https://app.example/prospects/1");
    // Název se escapuje pro HTML režim Telegramu
    expect(text).toContain("Podnik &lt;1&gt;");
  });

  it("bez přebytku žádné „další“", () => {
    expect(formatProspectSummary(items.slice(0, 3), "https://app.example")).not.toContain("další");
  });
});
