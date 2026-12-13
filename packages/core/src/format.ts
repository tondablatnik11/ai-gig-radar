/** Formátování pro UI (čeština, časové pásmo Praha). Bez Node závislostí – smí i do prohlížeče. */

const TIME_ZONE = "Europe/Prague";

function formatAmount(value: number, currency: string): string {
  return new Intl.NumberFormat("cs-CZ", {
    style: "currency",
    currency,
    maximumFractionDigits: value % 1 === 0 ? 0 : 2,
  }).format(value);
}

/**
 * Rozpočet poptávky, např. „2 500 Kč – 4 000 Kč“, „25 US$ – 40 US$ / h“, „neuvedeno“.
 */
export function formatBudget(
  min: number | null,
  max: number | null,
  currency: string | null,
  budgetType: string,
): string {
  if ((min === null && max === null) || !currency) return "neuvedeno";
  const suffix = budgetType === "hourly" ? " / h" : "";
  if (min !== null && max !== null && min !== max) {
    return `${formatAmount(min, currency)} – ${formatAmount(max, currency)}${suffix}`;
  }
  const single = (max ?? min) as number;
  const prefix = min === null ? "do " : max === null ? "od " : "";
  return `${prefix}${formatAmount(single, currency)}${suffix}`;
}

const dateTimeFormat = new Intl.DateTimeFormat("cs-CZ", {
  dateStyle: "medium",
  timeStyle: "short",
  timeZone: TIME_ZONE,
});

const dateFormat = new Intl.DateTimeFormat("cs-CZ", { dateStyle: "medium", timeZone: TIME_ZONE });

export function formatDateTime(iso: string | null | undefined): string {
  if (!iso) return "–";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "–" : dateTimeFormat.format(date);
}

export function formatDate(iso: string | null | undefined): string {
  if (!iso) return "–";
  const date = new Date(iso);
  return Number.isNaN(date.getTime()) ? "–" : dateFormat.format(date);
}
