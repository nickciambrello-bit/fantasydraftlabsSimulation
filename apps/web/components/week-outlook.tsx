// One player's week at a glance: his likely range as a bar, our over/under line, and the odds of a boom week or a dud.
// All read off the calibrated weekly range (engine projections/boomBust.ts), so it restates the projection; no new data.
import { weekBettingLine, weekRange } from "@fantasy-labs/engine";

const pct = (p: number) => `${Math.round(p * 100)}%`;

export function WeekOutlook({ projection, position, boomAt }: { projection: number; position: string; boomAt?: number }) {
  const line = weekBettingLine(projection, position, boomAt);
  const range = weekRange(projection, position);
  if (!line || !range) return null;
  const top = Math.max(range.ceiling, line.boomAt ?? 0) * 1.1 || 1;
  const at = (x: number) => `${Math.min(100, Math.max(0, (x / top) * 100))}%`;
  const overPct = line.over.startsWith("-") ? 1 - 100 / (100 + Number(line.over.slice(1))) : 100 / (100 + Number(line.over.slice(1)));
  return (
    <div className="mt-1 max-w-md">
      <div className="relative h-1.5 rounded-full bg-white/10" aria-hidden>
        <div className="absolute h-1.5 rounded-full bg-info-400/40" style={{ left: at(range.floor), width: `calc(${at(range.ceiling)} - ${at(range.floor)})` }} />
        <div className="absolute -top-0.5 h-2.5 w-0.5 bg-fg" style={{ left: at(line.line) }} />
        {line.boomAt !== null && <div className="absolute -top-0.5 h-2.5 w-0.5 bg-good-400" style={{ left: at(line.boomAt) }} />}
      </div>
      <div className="mt-1 flex flex-wrap gap-x-3 text-xs text-fg-muted">
        <span title="Our over/under: half his weeks land above this, half below.">
          O/U <b className="text-fg">{line.line}</b> ({pct(overPct)} over, {line.over})
        </span>
        {line.boomAt !== null && line.boomPct !== null && (
          <span className="text-good-300" title={`Boom = a top-12 week at ${position} (top-6 for QB/TE) this week: ${line.boomAt}+ points.`}>
            Boom {line.boomAt}+: {pct(line.boomPct)} ({line.boom})
          </span>
        )}
        <span className="text-bad-300" title="Dud = under half his projection.">
          Dud under {line.dudUnder}: {pct(line.dudPct)} ({line.dud})
        </span>
        <span className="text-fg-subtle">Range {range.floor}-{range.ceiling}</span>
      </div>
    </div>
  );
}
