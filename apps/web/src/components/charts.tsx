import { cn } from "cn";

// Lehké grafy bez knihovny (serverové komponenty). Jedna řada = jeden odstín (signal),
// tenké sloupce se zaobleným koncem, 2px mezera, tooltip na hover i focus klávesnicí,
// pod grafem rozbalitelná tabulka se stejnými daty.

export interface ColumnDatum {
  key: string;
  /** Plný popisek do tooltipu a tabulky. */
  label: string;
  /** Krátký popisek osy (vynechá se, pokud je prázdný). */
  axisLabel?: string;
  value: number;
  /** Zvýrazněný sloupec (plná barva); ostatní tlumeně. Bez zadání vše plně. */
  emphasis?: boolean;
}

function DataTable({
  caption,
  rows,
  valueHeader,
}: {
  caption: string;
  rows: Array<{ key: string; label: string; value: string }>;
  valueHeader: string;
}) {
  return (
    <details className="text-muted-foreground mt-3 text-xs">
      <summary className="hover:text-foreground w-fit cursor-pointer select-none">
        Zobrazit tabulku
      </summary>
      <table className="mt-2 w-full max-w-sm text-left">
        <caption className="sr-only">{caption}</caption>
        <thead>
          <tr className="border-border border-b">
            <th className="py-1 font-medium">Položka</th>
            <th className="py-1 text-right font-medium">{valueHeader}</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.key} className="border-border/60 border-b last:border-0">
              <td className="py-1">{row.label}</td>
              <td className="text-foreground py-1 text-right tabular-nums">{row.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </details>
  );
}

/** Sloupcový graf jedné řady (příliv po dnech, histogram skóre). */
export function ColumnChart({
  data,
  caption,
  valueHeader,
  formatValue = (value) => String(value),
  marker,
  height = 160,
}: {
  data: ColumnDatum[];
  caption: string;
  valueHeader: string;
  formatValue?: (value: number) => string;
  /** Svislá značka mezi sloupci: index sloupce, před kterým leží, a popisek. */
  marker?: { beforeIndex: number; label: string };
  height?: number;
}) {
  const max = Math.max(1, ...data.map((item) => item.value));
  const hasEmphasis = data.some((item) => item.emphasis !== undefined);
  return (
    <figure className="flex flex-col">
      <div className={cn("relative ml-8", marker ? "mt-6" : "mt-2")} style={{ height }}>
        {/* Recesivní mřížka a hodnoty osy v levém okraji (mimo plochu sloupců) */}
        <div aria-hidden="true" className="pointer-events-none absolute inset-0">
          <div className="border-border/70 absolute inset-x-0 top-0 border-t border-dashed" />
          <div className="border-border/50 absolute inset-x-0 top-1/2 border-t border-dashed" />
          <span className="text-muted-foreground absolute top-0 -left-8 w-6 -translate-y-1/2 text-right text-[10px] tabular-nums">
            {formatValue(max)}
          </span>
          <span className="text-muted-foreground absolute bottom-0 -left-8 w-6 translate-y-1/2 text-right text-[10px] tabular-nums">
            0
          </span>
        </div>
        <div
          role="img"
          aria-label={caption}
          className="border-border absolute inset-0 flex items-end gap-[2px] border-b"
        >
          {data.map((item, index) => {
            const pct = (item.value / max) * 100;
            const strong = !hasEmphasis || item.emphasis;
            return (
              <div
                key={item.key}
                tabIndex={0}
                className="group relative flex h-full min-w-0 flex-1 items-end outline-none"
              >
                {marker && marker.beforeIndex === index ? (
                  <div
                    aria-hidden="true"
                    className="border-foreground/50 absolute -top-5 bottom-0 -left-[2px] z-10 border-l border-dashed"
                  >
                    <span className="text-muted-foreground absolute -top-0.5 left-1 text-[10px] whitespace-nowrap">
                      {marker.label}
                    </span>
                  </div>
                ) : null}
                <div
                  className={cn(
                    "w-full rounded-t-[4px] transition-opacity group-hover:opacity-80 group-focus-visible:opacity-80",
                    strong ? "bg-signal" : "bg-signal/35",
                  )}
                  style={{ height: item.value > 0 ? `max(${pct}%, 3px)` : "0px" }}
                />
                <div className="bg-popover text-popover-foreground border-border pointer-events-none absolute bottom-full left-1/2 z-20 mb-1 hidden -translate-x-1/2 rounded-md border px-2 py-1 text-xs whitespace-nowrap shadow-md group-hover:block group-focus-visible:block">
                  <span className="text-muted-foreground">{item.label}</span>{" "}
                  <span className="font-semibold tabular-nums">{formatValue(item.value)}</span>
                </div>
              </div>
            );
          })}
        </div>
      </div>
      <div aria-hidden="true" className="mt-1.5 ml-8 flex gap-[2px]">
        {data.map((item) => (
          <span
            key={item.key}
            className="text-muted-foreground flex min-w-0 flex-1 justify-center overflow-visible text-[10px] whitespace-nowrap tabular-nums"
          >
            {item.axisLabel ?? ""}
          </span>
        ))}
      </div>
      <DataTable
        caption={caption}
        valueHeader={valueHeader}
        rows={data.map((item) => ({
          key: item.key,
          label: item.label,
          value: formatValue(item.value),
        }))}
      />
    </figure>
  );
}

export interface BarDatum {
  key: string;
  label: React.ReactNode;
  value: number;
  /** Doplňkový text vpravo za hodnotou (např. „3 silné“). */
  note?: string;
  href?: string;
}

/** Vodorovné pruhy s popisky – pořadí a podíl (stavy, zdroje). */
export function BarList({
  data,
  formatValue = (value) => String(value),
}: {
  data: BarDatum[];
  formatValue?: (value: number) => string;
}) {
  const max = Math.max(1, ...data.map((item) => item.value));
  return (
    <ul className="flex flex-col gap-2.5">
      {data.map((item) => {
        const row = (
          <>
            <div className="flex items-baseline justify-between gap-3 text-sm">
              <span className="min-w-0 truncate">{item.label}</span>
              <span className="shrink-0 tabular-nums">
                <span className="font-semibold">{formatValue(item.value)}</span>
                {item.note ? (
                  <span className="text-muted-foreground ml-1.5 text-xs">{item.note}</span>
                ) : null}
              </span>
            </div>
            <div className="bg-muted mt-1 h-1.5 overflow-hidden rounded-full">
              <div
                className="bg-signal h-full rounded-full"
                style={{ width: item.value > 0 ? `max(${(item.value / max) * 100}%, 4px)` : 0 }}
              />
            </div>
          </>
        );
        return (
          <li key={item.key}>
            {item.href ? (
              <a
                href={item.href}
                className="focus-visible:ring-ring/40 -mx-1.5 block rounded-md px-1.5 py-0.5 outline-none hover:bg-muted/60 focus-visible:ring-3"
              >
                {row}
              </a>
            ) : (
              row
            )}
          </li>
        );
      })}
    </ul>
  );
}
