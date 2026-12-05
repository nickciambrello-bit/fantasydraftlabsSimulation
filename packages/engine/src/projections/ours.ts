// Our own projections (built by packages/projections from public NFL stats;
// see docs/projections/). Data lives in data/our-projections.json, rebuilt by
// the "Projections" GitHub Actions workflow. Lines use the same three-part
// format as everything else in the engine, so any league's scoring applies.

import type { LastSeasonStats } from "../draft/signals";
import { scoreLine, type ScoringSettings, type StatLine } from "./scoring";

export type OurSeasonProjection = {
  games: number | null;
  /** Season totals: [standard points, receptions, passing TDs]. */
  line: StatLine;
  /** Half-PPR season points, and the calibrated 10th / 50th / 90th percentile outcomes. */
  half: number;
  p10: number | null;
  p50: number | null;
  p90: number | null;
  opp_per_game: { pass_att: number | null; carries: number | null; targets: number | null };
};

export type OurWeekProjection = {
  opp: string;
  line: StatLine;
  half: number;
  p10: number | null;
  p90: number | null;
  injury: string | null;
  /** Vegas implied points for his team this game (context only). */
  team_total?: number | null;
  /** Opponent's fantasy points allowed to his position so far vs league average (+0.15 = 15% more). Context only. */
  opp_vs_pos?: number | null;
};

export type OurPlayerProjection = {
  name: string;
  pos: string;
  team: string;
  gsis_id: string;
  season: OurSeasonProjection;
  week?: OurWeekProjection;
  /** Things ADP misprices (docs/backtests/what-beats-adp.md). */
  flags?: { rookie: boolean; missed_last_season: boolean };
  /** Last season's usage and efficiency (this season so far once it starts); draft-board flags (draft/signals.ts). */
  last?: LastSeasonStats;
  /** Risk-tag inputs (projections/boomBust.ts): age on Sept 1 of `season`, share of games played in each of the 3 seasons
   *  before it (most recent first, null = not in the league yet), and new team / new head coach vs last season. */
  risk?: { age: number | null; games: (number | null)[]; new_team: boolean; new_coach: boolean };
};

/** ADP price corrections, measured on 2020-2025 (each season's factor fitted on the other seasons: 0.81-0.86 and 0.90-0.99). */
export const MARKET_PRICE_FIXES = { missedLastSeason: 0.82, lateRookie: 0.95, lateRookieAfterPick: 84 };

/**
 * How much of the price fix the draft board applies. Half strength won the
 * 4,203-league replay (+33.0 vs +27.5 a season, ahead in 3 of 4 seasons, tighter
 * range) and was neutral in the draft rehearsal (+0.4); full strength was
 * noisier (docs/backtests/market-signals.md).
 */
export const DRAFT_BOARD_PRICE_FIX_STRENGTH = 0.5;

/** Multiplier for a player's market-based value: injury-returners and late-round rookies are overpriced by ADP. */
export function marketPriceFix(flags: { rookie?: boolean; missed_last_season?: boolean } | undefined, overallRank: number, strength = 1): number {
  if (!flags) return 1;
  const part = (f: number) => 1 - (1 - f) * strength;
  let m = 1;
  if (flags.missed_last_season) m *= part(MARKET_PRICE_FIXES.missedLastSeason);
  if (flags.rookie && overallRank > MARKET_PRICE_FIXES.lateRookieAfterPick) m *= part(MARKET_PRICE_FIXES.lateRookie);
  return m;
}

/** One player in our own weekly rankings (expected half-PPR points; ours only, no other site's numbers). */
export type OurRankedPlayer = {
  gsis_id: string;
  sleeper_id: string | null;
  name: string;
  team: string;
  opp: string;
  /** Half-PPR points if he plays. */
  pts: number;
  /** Chance he plays (0-1). */
  play: number;
  /** pts x play: what the ranking sorts by. */
  xpts: number;
  injury: string | null;
};

export type OurWeeklyRankings = {
  scoring: string;
  made_at: string;
  /** Set when game-day inactives were applied (Sunday mornings). */
  inactives_checked_at?: string;
  about: string;
  QB: OurRankedPlayer[];
  RB: OurRankedPlayer[];
  WR: OurRankedPlayer[];
  TE: OurRankedPlayer[];
};

export type OurProjectionFile = {
  generated_at: string;
  as_of: string;
  season: number;
  model: string;
  about: string;
  credits: string[];
  week: { week: number; rankings?: OurWeeklyRankings } | null;
  /** Keyed by Sleeper player id (or "gsis:<id>" when Sleeper's id is unknown). */
  players: Record<string, OurPlayerProjection>;
};

/** Season-long points for a league's scoring. */
export function ourSeasonPoints(p: OurPlayerProjection, scoring: ScoringSettings): number {
  return scoreLine(p.season.line, p.pos, scoring);
}

/** This week's points for a league's scoring, or null when the file has no week (preseason) or the player has no game. */
export function ourWeekPoints(p: OurPlayerProjection, scoring: ScoringSettings): number | null {
  return p.week ? scoreLine(p.week.line, p.pos, scoring) : null;
}

/** Floor / ceiling for a league's scoring: the half-PPR percentiles scaled to the league's season points. */
export function ourSeasonRange(p: OurPlayerProjection, scoring: ScoringSettings): { low: number; mid: number; high: number } | null {
  const { p10, p50, p90, half } = p.season;
  if (p10 === null || p90 === null || p50 === null || !half) return null;
  const k = ourSeasonPoints(p, scoring) / half;
  return { low: p10 * k, mid: p50 * k, high: p90 * k };
}
