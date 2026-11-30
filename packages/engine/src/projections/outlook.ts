// Player outlooks from historical analogs.
//
// Instead of a formula like "RB points = 18 - 0.28 x position rank", a
// player's outlook is the set of real player-seasons drafted at a similar
// position rank since 2018, each weighted by how close its rank was. Drawing
// a season means picking one of those real seasons and replaying its weeks,
// so busts, injuries, byes and breakouts all show up as often as they really
// happened, and a player's weeks stay tied to each other within a season.

import type { Rng } from "../rng";
import { scoreLine, type ScoringSettings, type StatLine } from "./scoring";

export type SkillPosition = "QB" | "RB" | "WR" | "TE";
export const SKILL_POSITIONS: readonly SkillPosition[] = ["QB", "RB", "WR", "TE"];

/** One drafted player-season (see data/analogs.json). */
export type AnalogSeason = {
  /** Season. */
  s: number;
  /** Player name. */
  n: string;
  /** Position. */
  p: string;
  /** Preseason ADP. */
  adp: number;
  /** Preseason position rank by ADP (1 = first drafted at the position). */
  pr: number;
  /** Week-by-week stat lines; null = no stats that week (bye, injury, inactive). */
  w: (StatLine | null)[];
};

export type AnalogLibrary = {
  weeks: number;
  players: AnalogSeason[];
};

export type OutlookInput = {
  id: string;
  position: SkillPosition;
  /** Where the player ranks at his position on your board (1 = best). */
  positionRank: number;
  /**
   * Optional points-per-game projection (e.g. from an uploaded projection
   * file). When given, the analogs are rescaled so their average game
   * matches it, keeping their spread and missed-game rate.
   */
  projectedPerGame?: number;
};

export type OutlookOptions = {
  /** Kernel width on log position rank. 0.25 is about +/-25% of the rank. */
  bandwidth?: number;
  /** Leave this season out (for backtests). */
  excludeSeason?: number;
};

export type PlayerOutlook = {
  id: string;
  position: SkillPosition;
  positionRank: number;
  /** Scored weekly points per analog; NaN = didn't play that week. */
  analogWeeks: Float64Array[];
  analogLabels: string[];
  /** Normalized weights, same order as analogWeeks. */
  weights: number[];
  /** Expected points per game played. */
  perGame: number;
  /** Expected points per week, counting weeks he doesn't play as 0. */
  perWeek: number;
  /** Expected share of weeks he plays. */
  availability: number;
  /** Season-total distribution (all weeks). */
  season: { mean: number; p10: number; p50: number; p90: number };
};

const MIN_WEIGHT = 0.01;

export function buildOutlook(
  input: OutlookInput,
  library: AnalogLibrary,
  scoring: ScoringSettings,
  options: OutlookOptions = {}
): PlayerOutlook {
  const h = options.bandwidth ?? 0.25;
  const target = Math.log(Math.max(1, input.positionRank));

  const chosen: { season: AnalogSeason; weight: number }[] = [];
  for (const season of library.players) {
    if (season.p !== input.position) continue;
    if (options.excludeSeason !== undefined && season.s === options.excludeSeason) continue;
    const z = (Math.log(season.pr) - target) / h;
    const weight = Math.exp(-0.5 * z * z);
    if (weight >= MIN_WEIGHT) chosen.push({ season, weight });
  }
  if (chosen.length === 0) {
    // Deeper than anyone in the library: use the deepest analogs we have.
    const pool = library.players
      .filter((s) => s.p === input.position && s.s !== options.excludeSeason)
      .sort((a, b) => b.pr - a.pr)
      .slice(0, 10);
    for (const season of pool) chosen.push({ season, weight: 1 });
  }

  const total = chosen.reduce((sum, c) => sum + c.weight, 0);
  const weights = chosen.map((c) => c.weight / total);
  let analogWeeks = chosen.map(({ season }) =>
    Float64Array.from(season.w, (line) => (line ? scoreLine(line, input.position, scoring) : NaN))
  );

  let { perGame, availability } = summarize(analogWeeks, weights);
  if (input.projectedPerGame !== undefined && perGame > 0) {
    const factor = clamp(input.projectedPerGame / perGame, 0.5, 2);
    analogWeeks = analogWeeks.map((weeks) => weeks.map((v) => v * factor));
    ({ perGame, availability } = summarize(analogWeeks, weights));
  }

  const totals = analogWeeks.map(seasonTotal);
  return {
    id: input.id,
    position: input.position,
    positionRank: input.positionRank,
    analogWeeks,
    analogLabels: chosen.map(({ season }) => `${season.n} ${season.s}`),
    weights,
    perGame,
    perWeek: perGame * availability,
    availability,
    season: {
      mean: totals.reduce((sum, t, i) => sum + t * weights[i], 0),
      p10: weightedQuantile(totals, weights, 0.1),
      p50: weightedQuantile(totals, weights, 0.5),
      p90: weightedQuantile(totals, weights, 0.9),
    },
  };
}

/**
 * Draws one season for a player: picks an analog by weight and replays its
 * weeks from a random starting week (wrapping around), so injury stretches
 * stay together but don't always land in the same weeks.
 */
export function drawSeason(outlook: PlayerOutlook, rng: Rng): Float64Array {
  let u = rng.next();
  let index = outlook.weights.length - 1;
  for (let i = 0; i < outlook.weights.length; i++) {
    u -= outlook.weights[i];
    if (u <= 0) { index = i; break; }
  }
  const source = outlook.analogWeeks[index];
  const n = source.length;
  const shift = Math.floor(rng.next() * n);
  const out = new Float64Array(n);
  for (let i = 0; i < n; i++) out[i] = source[(i + shift) % n];
  return out;
}

/** Positions ranked within a board: turns overall order into position ranks. */
export function positionRanks<T extends { position: string | null }>(board: readonly T[]): Map<T, number> {
  const counts: Record<string, number> = {};
  const out = new Map<T, number>();
  for (const row of board) {
    const pos = row.position ?? "?";
    counts[pos] = (counts[pos] ?? 0) + 1;
    out.set(row, counts[pos]);
  }
  return out;
}

export function seasonTotal(weeks: ArrayLike<number>): number {
  let sum = 0;
  for (let i = 0; i < weeks.length; i++) if (!Number.isNaN(weeks[i])) sum += weeks[i];
  return sum;
}

export function weightedQuantile(values: number[], weights: number[], q: number): number {
  const order = values.map((v, i) => i).sort((a, b) => values[a] - values[b]);
  let cumulative = 0;
  for (const i of order) {
    cumulative += weights[i];
    if (cumulative >= q) return values[i];
  }
  return values[order[order.length - 1]];
}

function summarize(analogWeeks: Float64Array[], weights: number[]) {
  let points = 0, played = 0, weeks = 0;
  analogWeeks.forEach((season, i) => {
    for (const v of season) {
      weeks += weights[i];
      if (!Number.isNaN(v)) { points += v * weights[i]; played += weights[i]; }
    }
  });
  return { perGame: played > 0 ? points / played : 0, availability: weeks > 0 ? played / weeks : 0 };
}

function clamp(v: number, lo: number, hi: number) {
  return Math.max(lo, Math.min(hi, v));
}
