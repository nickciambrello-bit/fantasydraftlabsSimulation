// Presentational half of WeekOutlook (week-outlook.tsx): the range bar and the O/U · Boom · Dud line from numbers
// already worked out, so client components (the player pop-up) can show it without loading the engine.
const pct = (p: number) => `${Math.round(p * 100)}%`;

export type WeekOutlookNumbers = {
  line: number;
  overPct: number;
  boomAt: number | null;
  boomPct: number | null;
  dudUnder: number;
  dudPct: number;
  floor: number;
  ceiling: number;
};

export function WeekOutlookView({ o, position, className = "mt-1 max-w-md" }: { o: WeekOutlookNumbers; position: string; className?: string }) {
  const top = Math.max(o.ceiling, o.boomAt ?? 0) * 1.1 || 1;
  const at = (x: number) => `${Math.min(100, Math.max(0, (x / top) * 100))}%`;
  return (
    <div className={className}>
      <div className="relative h-1.5 rounded-full bg-white/10" aria-hidden>
        <div className="absolute h-1.5 rounded-full bg-info-400/40" style={{ left: at(o.floor), width: `calc(${at(o.ceiling)} - ${at(o.floor)})` }} />
        <div className="absolute -top-0.5 h-2.5 w-0.5 bg-fg" style={{ left: at(o.line) }} />
        {o.boomAt !== null && <div className="absolute -top-0.5 h-2.5 w-0.5 bg-good-400" style={{ left: at(o.boomAt) }} />}
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-fg-muted">
        <span title={`Our over/under (his median week): ${pct(o.overPct)} over. Likely range ${o.floor} to ${o.ceiling}.`}>
          O/U <b className="text-fg">{o.line}</b>
        </span>
        {o.boomAt !== null && o.boomPct !== null && (
          <span className="text-good-300" title={`Boom = ${o.boomAt}+ points, a top-12 week at ${position} (top-6 QB/TE).`}>
            Boom {pct(o.boomPct)}
          </span>
        )}
        <span className="text-bad-300" title={`Dud = under ${o.dudUnder} points (half his projection).`}>
          Dud {pct(o.dudPct)}
        </span>
      </div>
    </div>
  );
}
