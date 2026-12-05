// Weekly projections: Sleeper's number blended with ours, plus a calibrated
// floor / median / ceiling.
//
// Backtest (docs/backtests/weekly-projections.md, 2021-2025, every week
// projected with pregame information only): Sleeper's weekly projections beat
// ours on their own, but a blend that is mostly Sleeper with 20-35% ours beat
// Sleeper in all 5 seasons. The ranges come from how real games landed around
// the blended number, by position AND projection size (a 20-point QB and a
// 6-point WR3 have very different shapes), which fixed the old ranges' too-low
// ceilings and too-high floors.
//
// Data: data/weekly-blend.json, written by research/weekly/compare.py.

import blendData from "../../data/weekly-blend.json";

type Band = { from: number; to: number; n: number; q: number[] };

const DATA = blendData as unknown as { weights: Record<string, number>; espn_weights?: Record<string, [number, number]>; ratios: Record<string, Band[]> };

/** Share of OUR weekly projection in the blend, by position (the rest is Sleeper's). K and DEF: Sleeper only. */
export const WEEKLY_BLEND_WEIGHTS: Record<string, number> = DATA.weights;

/**
 * When ESPN's weekly projection is also available: [share of ours, share of ESPN], the rest Sleeper's.
 * Benchmark (docs/backtests/beat-the-sites.md): typical miss 6.232 -> 6.209 on 2021-2025 (each season fitted
 * on the others, better in 4 of 5) and 6.267 -> 6.248 on 2026 weeks 1-13, which nothing was fitted on.
 */
export const WEEKLY_ESPN_WEIGHTS: Record<string, [number, number]> = DATA.espn_weights ?? {};

/**
 * This week's projection: Sleeper's (already in league scoring, with the
 * fact-check correction) blended with ours and, when we have it, ESPN's.
 * Falls back to fewer sources when one is missing, and keeps Sleeper's when it
 * is near zero (Sleeper knows he isn't playing or has lost his role).
 */
export function blendWeekPoints(sleeper: number, ours: number | null | undefined, position: string, espn?: number | null): number {
  const ok = (x: number | null | undefined): x is number => x !== null && x !== undefined && Number.isFinite(x);
  if (sleeper < 0.5) return sleeper;
  const three = WEEKLY_ESPN_WEIGHTS[position];
  if (three && ok(espn)) {
    const [wo, we] = three;
    if (ok(ours)) return Math.round((wo * ours + we * espn + (1 - wo - we) * sleeper) * 100) / 100;
    // no number of ours: Sleeper and ESPN in the same proportion as in the three-way blend
    const k = we / (1 - wo);
    return Math.round((k * espn + (1 - k) * sleeper) * 100) / 100;
  }
  const w = WEEKLY_BLEND_WEIGHTS[position] ?? 0;
  if (!ok(ours) || w === 0) return sleeper;
  return Math.round((w * ours + (1 - w) * sleeper) * 100) / 100;
}

/** The 101 quantiles (0%..100%) of actual / projected for a player's position and projection size, or null for K/DEF. */
export function weekRatioQuantiles(position: string, projection: number): number[] | null {
  const bands = DATA.ratios[position];
  if (!bands || bands.length === 0) return null;
  const inBand = bands.find((b) => projection >= b.from && projection < b.to);
  if (inBand) return inBand.q;
  // Outside the bands we have data for: use the nearest one.
  return projection < bands[0].from ? bands[0].q : bands[bands.length - 1].q;
}

export type WeekRange = { floor: number; median: number; ceiling: number };

/**
 * Floor (10th percentile), median and ceiling (90th percentile) for this
 * week, in the same scoring as `projection`. 8 in 10 games land between floor
 * and ceiling; half land under the median (which sits below the average,
 * because big games pull the average up).
 */
export function weekRange(projection: number, position: string): WeekRange | null {
  if (!(projection > 0)) return projection === 0 ? { floor: 0, median: 0, ceiling: 0 } : null;
  const q = weekRatioQuantiles(position, projection);
  if (!q) return null;
  const r = (x: number) => Math.round(x * 10) / 10;
  return { floor: r(Math.max(0, projection * q[10])), median: r(projection * q[50]), ceiling: r(projection * q[90]) };
}

/** How far apart ours and Sleeper's must be (league points) before we point it out. */
export const DISAGREEMENT_POINTS = 2;

export type SourceDisagreement = { gap: number; leaning: "higher" | "lower"; note: string };

/**
 * When our model and Sleeper's differ by 2+ points, a plain-language note.
 * Backtest 2021-2025 (docs/backtests/weekly-projections.md): in those weeks
 * the real score moved our way 54% of the time, by about a third of the gap
 * on average, which is what the blend already does. So it's a "lean", not a
 * reason to overrule the blend.
 */
export function sourceDisagreement(sleeper: number, ours: number | null | undefined, position: string): SourceDisagreement | null {
  if (ours === null || ours === undefined || !Number.isFinite(ours) || sleeper < 0.5 || !(position in WEEKLY_BLEND_WEIGHTS)) return null;
  const gap = Math.round((ours - sleeper) * 10) / 10;
  if (Math.abs(gap) < DISAGREEMENT_POINTS) return null;
  const leaning = gap > 0 ? "higher" : "lower";
  return {
    gap,
    leaning,
    note: `Our model has him ${Math.abs(gap).toFixed(1)} pts ${leaning} than Sleeper (${ours.toFixed(1)} vs ${sleeper.toFixed(1)}). When the two split like this, the real score lands on our side a bit more often than not, so lean ${leaning === "higher" ? "up" : "down"}; the blend already does that.`,
  };
}
