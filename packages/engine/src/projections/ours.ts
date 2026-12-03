// Our own projections (built by packages/projections from public NFL stats;
// see docs/projections/). Data lives in data/our-projections.json, rebuilt by
// the "Projections" GitHub Actions workflow. Lines use the same three-part
// format as everything else in the engine, so any league's scoring applies.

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
};

export type OurPlayerProjection = {
  name: string;
  pos: string;
  team: string;
  gsis_id: string;
  season: OurSeasonProjection;
  week?: OurWeekProjection;
};

export type OurProjectionFile = {
  generated_at: string;
  as_of: string;
  season: number;
  model: string;
  about: string;
  credits: string[];
  week: { week: number } | null;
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
