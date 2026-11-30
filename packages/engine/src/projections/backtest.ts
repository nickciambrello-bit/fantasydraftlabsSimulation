// Leave-one-season-out backtest of player outlooks.
//
// For each season, every drafted player's outlook is built WITHOUT that
// season's data, then compared to what he actually scored. Two questions:
//   1. Calibration: does the real season land inside the 10th-90th
//      percentile range about 80% of the time? (A range that's right 80% of
//      the time is what makes simulated playoff odds trustworthy.)
//   2. Accuracy: how far is the expected season total from the real one,
//      compared with the formulas the apps use today?

import { buildOutlook, seasonTotal, type AnalogLibrary, type SkillPosition, SKILL_POSITIONS } from "./outlook";
import { scoreLine, type ScoringSettings } from "./scoring";

const SEASON_WEEKS = 17;

/** Fantasy Draft Labs v1.7.1 fallback when no projections are uploaded (app.js projectionProfileForPlayer). */
export function v171WeeklyFormula(position: SkillPosition, positionRank: number): number {
  const base = { QB: 23, RB: 18, WR: 17, TE: 14 }[position];
  const decay = { QB: 0.34, RB: 0.28, WR: 0.24, TE: 0.22 }[position];
  return Math.max(4, base - positionRank * decay);
}

/** This repo's Strategy Lab estimate (strategyLabEngine estimatePPG), keyed on OVERALL rank. */
export function repoPpgFormula(position: SkillPosition, overallRank: number): number {
  const c = {
    QB: { base: 24, slope: 0.15, floor: 12 },
    RB: { base: 22, slope: 0.12, floor: 4 },
    WR: { base: 20, slope: 0.1, floor: 4 },
    TE: { base: 15, slope: 0.2, floor: 3 },
  }[position];
  return Math.max(c.floor, c.base - c.slope * (overallRank - 1));
}

export type BacktestRow = {
  position: SkillPosition | "ALL";
  n: number;
  /** Share of real seasons inside the predicted 10th-90th range (target 80%). */
  coverage80: number;
  /** Share inside the 25th-75th range (target 50%). */
  coverage50: number;
  /** Mean absolute error of the season total, in fantasy points. */
  maeAnalogs: number;
  maeV171: number;
  maeRepo: number;
  /** Average predicted minus actual (positive = too optimistic). */
  biasAnalogs: number;
  biasV171: number;
  biasRepo: number;
};

export type BacktestOptions = {
  /** Only players drafted inside this position rank (default: QB 24, RB 50, WR 60, TE 24). */
  maxPositionRank?: Partial<Record<SkillPosition, number>>;
};

export function backtestOutlooks(
  library: AnalogLibrary,
  scoring: ScoringSettings,
  options: BacktestOptions = {}
): { rows: BacktestRow[]; seasons: number[] } {
  const maxRank = { QB: 24, RB: 50, WR: 60, TE: 24, ...options.maxPositionRank };
  const seasons = [...new Set(library.players.map((p) => p.s))].sort();
  type Acc = { n: number; c80: number; c50: number; ea: number; ev: number; er: number; ba: number; bv: number; br: number };
  const acc: Record<string, Acc> = {};
  const add = (key: string) => (acc[key] ??= { n: 0, c80: 0, c50: 0, ea: 0, ev: 0, er: 0, ba: 0, bv: 0, br: 0 });

  for (const season of seasons) {
    const drafted = library.players.filter((p) => p.s === season).sort((a, b) => a.adp - b.adp);
    drafted.forEach((player, index) => {
      const position = player.p as SkillPosition;
      if (!SKILL_POSITIONS.includes(position) || player.pr > maxRank[position]) return;
      const actual = seasonTotal(player.w.map((l) => (l ? scoreLine(l, position, scoring) : NaN)));
      const outlook = buildOutlook(
        { id: `${player.n}-${season}`, position, positionRank: player.pr },
        library,
        scoring,
        { excludeSeason: season }
      );
      const totals = outlook.analogWeeks.map(seasonTotal);
      const q = (p: number) => quantile(totals, outlook.weights, p);
      const v171 = v171WeeklyFormula(position, player.pr) * SEASON_WEEKS;
      const repo = repoPpgFormula(position, index + 1) * SEASON_WEEKS;

      for (const key of [position, "ALL"]) {
        const a = add(key);
        a.n += 1;
        if (actual >= q(0.1) && actual <= q(0.9)) a.c80 += 1;
        if (actual >= q(0.25) && actual <= q(0.75)) a.c50 += 1;
        a.ea += Math.abs(outlook.season.mean - actual);
        a.ev += Math.abs(v171 - actual);
        a.er += Math.abs(repo - actual);
        a.ba += outlook.season.mean - actual;
        a.bv += v171 - actual;
        a.br += repo - actual;
      }
    });
  }

  const rows: BacktestRow[] = [...SKILL_POSITIONS, "ALL" as const].map((position) => {
    const a = acc[position] ?? { n: 0, c80: 0, c50: 0, ea: 0, ev: 0, er: 0, ba: 0, bv: 0, br: 0 };
    const n = Math.max(1, a.n);
    const r1 = (v: number) => Math.round(v * 10) / 10;
    return {
      position,
      n: a.n,
      coverage80: r1((a.c80 / n) * 100),
      coverage50: r1((a.c50 / n) * 100),
      maeAnalogs: r1(a.ea / n),
      maeV171: r1(a.ev / n),
      maeRepo: r1(a.er / n),
      biasAnalogs: r1(a.ba / n),
      biasV171: r1(a.bv / n),
      biasRepo: r1(a.br / n),
    };
  });
  return { rows, seasons };
}

// Interpolated weighted quantile, so ties at the edges of the range don't
// count a season as "inside" more often than it should be.
function quantile(values: number[], weights: number[], p: number): number {
  const order = values.map((_, i) => i).sort((a, b) => values[a] - values[b]);
  let cumulative = 0;
  let prevValue = values[order[0]];
  let prevCum = 0;
  for (const i of order) {
    const mid = cumulative + weights[i] / 2;
    if (mid >= p) {
      if (mid === prevCum) return values[i];
      const t = (p - prevCum) / (mid - prevCum);
      return prevValue + Math.max(0, Math.min(1, t)) * (values[i] - prevValue);
    }
    cumulative += weights[i];
    prevValue = values[i];
    prevCum = mid;
  }
  return values[order[order.length - 1]];
}
