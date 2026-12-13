import { cn } from "cn";

/**
 * Značka aplikace: tři oblouky radaru a paprsek. Paprsek se otáčí jen během běhu
 * (data-active), s ohledem na prefers-reduced-motion.
 */
export function RadarGlyph({
  active = false,
  className,
}: {
  active?: boolean;
  className?: string;
}) {
  return (
    <svg
      viewBox="0 0 32 32"
      aria-hidden="true"
      data-active={active ? "" : undefined}
      className={cn("radar-glyph size-8 shrink-0", className)}
    >
      <circle cx="16" cy="16" r="14.5" fill="none" stroke="currentColor" strokeOpacity=".25" />
      <circle cx="16" cy="16" r="9.5" fill="none" stroke="currentColor" strokeOpacity=".35" />
      <circle cx="16" cy="16" r="4.5" fill="none" stroke="currentColor" strokeOpacity=".5" />
      <g className="radar-sweep">
        <path
          d="M16 16 L16 1.5 A14.5 14.5 0 0 1 28.6 8.8 Z"
          fill="var(--signal)"
          fillOpacity=".35"
        />
        <line x1="16" y1="16" x2="16" y2="1.5" stroke="var(--signal)" strokeWidth="1.5" />
      </g>
      <circle cx="22.5" cy="9" r="1.6" fill="var(--signal)" />
      <circle cx="16" cy="16" r="1.4" fill="currentColor" />
    </svg>
  );
}
