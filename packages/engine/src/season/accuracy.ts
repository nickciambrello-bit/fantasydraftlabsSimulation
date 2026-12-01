// Scoring the app's own predictions against what happened.
//
// Two kinds of calls get graded:
//  - probabilities (win this matchup, make the playoffs): "when we said 70%,
//    did it happen about 70% of the time?" (calibration) plus the Brier score
//    (average squared miss; 0.25 is a coin flip, lower is better);
//  - point projections: average miss (MAE) and bias (are we high or low?).
//
// The fit* helpers turn those grades into corrections the engine can apply.

export type ProbCall = { p: number; happened: boolean };

export function brierScore(calls: ProbCall[]): number {
  if (!calls.length) return NaN;
  return calls.reduce((s, c) => s + (c.p - (c.happened ? 1 : 0)) ** 2, 0) / calls.length;
}

export function logLoss(calls: ProbCall[]): number {
  if (!calls.length) return NaN;
  const eps = 1e-4;
  return (
    -calls.reduce((s, c) => {
      const p = Math.min(1 - eps, Math.max(eps, c.p));
      return s + (c.happened ? Math.log(p) : Math.log(1 - p));
    }, 0) / calls.length
  );
}

export type CalibrationRow = { from: number; to: number; n: number; predicted: number; actual: number };

/** Groups calls into probability buckets (default 0-10%, 10-20%, ...). */
export function calibrationTable(calls: ProbCall[], edges: number[] = [0, 0.1, 0.2, 0.3, 0.4, 0.5, 0.6, 0.7, 0.8, 0.9, 1.0001]): CalibrationRow[] {
  const rows: CalibrationRow[] = [];
  for (let i = 0; i < edges.length - 1; i++) {
    const inBin = calls.filter((c) => c.p >= edges[i] && c.p < edges[i + 1]);
    if (!inBin.length) continue;
    rows.push({
      from: edges[i],
      to: Math.min(1, edges[i + 1]),
      n: inBin.length,
      predicted: inBin.reduce((s, c) => s + c.p, 0) / inBin.length,
      actual: inBin.filter((c) => c.happened).length / inBin.length,
    });
  }
  return rows;
}

/** Pulls a probability toward 50% (k < 1) or away from it (k > 1). k = 1 leaves it alone. */
export function shrinkProbability(p: number, k: number): number {
  return Math.min(1, Math.max(0, 0.5 + (p - 0.5) * k));
}

/** The shrink factor (0.3-1.5) that minimizes the Brier score on these calls. */
export function fitShrink(calls: ProbCall[]): { k: number; before: number; after: number } {
  const before = brierScore(calls);
  let best = { k: 1, after: before };
  for (let k = 0.3; k <= 1.5001; k += 0.01) {
    const score = brierScore(calls.map((c) => ({ p: shrinkProbability(c.p, k), happened: c.happened })));
    if (score < best.after - 1e-12) best = { k: Math.round(k * 100) / 100, after: score };
  }
  return { k: best.k, before, after: best.after };
}

export type PointCall = { position: string; projected: number; actual: number };
export type PointErrorRow = { position: string; n: number; mae: number; bias: number; projectedAvg: number; actualAvg: number };

/** Average miss and bias by position (bias > 0 means players scored more than projected). */
export function pointErrors(calls: PointCall[]): PointErrorRow[] {
  const byPos = new Map<string, PointCall[]>();
  for (const c of calls) {
    if (!byPos.has(c.position)) byPos.set(c.position, []);
    byPos.get(c.position)!.push(c);
  }
  const all = { position: "All", list: calls };
  return [...[...byPos.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([position, list]) => ({ position, list })), all]
    .filter((g) => g.list.length)
    .map(({ position, list }) => {
      const n = list.length;
      const projectedAvg = list.reduce((s, c) => s + c.projected, 0) / n;
      const actualAvg = list.reduce((s, c) => s + c.actual, 0) / n;
      return {
        position,
        n,
        mae: list.reduce((s, c) => s + Math.abs(c.actual - c.projected), 0) / n,
        bias: actualAvg - projectedAvg,
        projectedAvg,
        actualAvg,
      };
    });
}

/**
 * Per-position projection multipliers (actual / projected), pulled toward 1
 * by `prior` pseudo-games so a small sample can't swing them far, and kept
 * within 0.85-1.15.
 */
export function fitPositionScale(calls: PointCall[], prior = 300): Record<string, number> {
  const out: Record<string, number> = {};
  for (const row of pointErrors(calls)) {
    if (row.position === "All" || row.projectedAvg <= 0) continue;
    const ratio = row.actualAvg / row.projectedAvg;
    const w = row.n / (row.n + prior);
    out[row.position] = Math.round(Math.min(1.15, Math.max(0.85, 1 + (ratio - 1) * w)) * 1000) / 1000;
  }
  return out;
}

/**
 * Fact-check correction for Sleeper's weekly projections, by position
 * (docs/backtests/jando-factcheck.md). Multiplies a player's projected points.
 * Positions not listed are left alone.
 */
export const PROJECTION_SCALE: Record<string, number> = {
  // JandO 2025 + 2026 starters: WRs scored ~5% under Sleeper's projection in
  // both seasons, kickers a bit over. Other positions were within 2%: left alone.
  WR: 0.955,
  K: 1.046,
};

export function projectionScale(position: string): number {
  return PROJECTION_SCALE[position] ?? 1;
}
