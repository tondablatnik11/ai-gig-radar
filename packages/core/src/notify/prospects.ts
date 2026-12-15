import { escapeHtml } from "./telegram";

// Souhrn nových silných leadů z hledání klientů (jedna Telegram zpráva za běh).

export interface ProspectSummaryItem {
  id: number;
  name: string;
  municipality: string | null;
  score: number;
  topFinding: string | null;
}

const MAX_ITEMS = 10;

export function formatProspectSummary(items: ProspectSummaryItem[], appBaseUrl: string): string {
  const base = appBaseUrl.replace(/\/+$/, "");
  const sorted = [...items].sort((a, b) => b.score - a.score);
  const lines = [`🏪 <b>Klienti: ${items.length} nových příležitostí</b>`];
  for (const item of sorted.slice(0, MAX_ITEMS)) {
    const place = item.municipality ? `, ${escapeHtml(item.municipality)}` : "";
    lines.push(
      `<b>${item.score}</b> <a href="${escapeHtml(`${base}/prospects/${item.id}`)}">${escapeHtml(item.name)}</a>${place}`,
    );
    if (item.topFinding) lines.push(`   ${escapeHtml(item.topFinding)}`);
  }
  if (items.length > MAX_ITEMS) lines.push(`+${items.length - MAX_ITEMS} další v aplikaci`);
  return lines.join("\n");
}
