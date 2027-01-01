// "Signal or noise?" on the player pop-up: what we expected from a player
// before the season, what he's done since, how much of the difference to
// believe, and why.
//
// The difference (points a game so far minus the week 1 projection) is split
// into three parts:
// - workload: extra or fewer opportunities (QB pass attempts + carries, RB
//   carries + targets, WR/TE targets + carries) at the points per opportunity
//   we expected;
// - efficiency: yards and catches per opportunity;
// - touchdowns: touchdown points minus expected touchdown points.
// How much of each part carried into the rest of the season in 2021-2026
// (docs/backtests/signal-or-noise.md, research/signal-noise/backtest.py), by
// position and stage of the season, is in data/signal-noise.json.
//
// Explanation only: nothing here feeds a projection, a ranking or a
// recommendation.

import factors from "@/data/signal-noise.json";
import type { SleeperWeekEntry } from "./playerCard";
import { statPoints } from "./sleeperSeason";

export type Part = {
  key: "usage" | "efficiency" | "touchdowns";
  /** Points a game this part added (+) or cost (-) so far. */
  points: number;
  /** Share of it that carried over in past seasons at this point of the season. */
  keeps: number;
};

export type SignalNoise = {
  position: string;
  /** Points a game we expected before the season (his week 1 projection, or his first projected game in weeks 2-3). */
  expected: number;
  expectedWeek: number;
  /** Points a game so far. */
  actual: number;
  games: number;
  /** What to believe now: points a game going forward. */
  believe: number;
  verdict: "on track" | "usage" | "touchdowns" | "mixed";
  headline: string;
  parts: Part[];
  /** Plain facts behind the parts. */
  usage: { label: string; expected: number; actual: number };
  tds: { expected: number; actual: number };
  snaps: { season: number | null; last3: number | null };
  /** The stage whose factors were used (e.g. 7 = from after week 7). */
  afterWeek: number;
};

export type Factor = { afterWeek: number; usage: number; efficiency: number; touchdowns: number; base: number };
const BY_POSITION = (factors as { byPosition: Record<string, Factor[]> }).byPosition;

/** His position's factors for the latest stage at or before `weeksDone` (null before week 3 is done). */
export function factorsFor(position: string, weeksDone: number, table: Factor[] | undefined = BY_POSITION[position]): Factor | null {
  let f: Factor | null = null;
  for (const x of table ?? []) if (x.afterWeek <= weeksDone) f = x;
  return f;
}

const OPP_LABEL: Record<string, string> = { QB: "pass attempts + carries", RB: "carries + targets", WR: "targets", TE: "targets" };

function opportunities(s: Record<string, number>, position: string): number {
  const n = (k: string) => s[k] ?? 0;
  if (position === "QB") return n("pass_att") + n("rush_att");
  if (position === "RB") return n("rush_att") + n("rec_tgt");
  return n("rec_tgt") + n("rush_att");
}
const tdCount = (s: Record<string, number>, position: string) =>
  (position === "QB" ? s.pass_td ?? 0 : 0) + (s.rush_td ?? 0) + (s.rec_td ?? 0);

/** Touchdown points only, in the league's scoring (half-PPR values when the league has none). */
function tdPoints(s: Record<string, number>, scoring: Record<string, number> | null | undefined): number {
  const sc = scoring && Object.keys(scoring).length ? scoring : { pass_td: 4, rush_td: 6, rec_td: 6 };
  return (s.pass_td ?? 0) * (sc.pass_td ?? 4) + (s.rush_td ?? 0) * (sc.rush_td ?? 6) + (s.rec_td ?? 0) * (sc.rec_td ?? 6);
}
/** Points from a stat line; with no league scoring, Sleeper's half-PPR total. */
function points(s: Record<string, number>, scoring: Record<string, number> | null | undefined, position: string): number {
  return scoring && Object.keys(scoring).length ? statPoints(s, scoring, position) : s.pts_half_ppr ?? 0;
}

const r1 = (x: number) => Math.round(x * 10) / 10;
const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

/**
 * The card, or null when there isn't enough to say: not a QB/RB/WR/TE, fewer
 * than 3 games, before week 3 is done, or no preseason projection of 5+
 * half-PPR points (the players the backtest covered).
 */
export function signalOrNoise(input: {
  position: string;
  /** The week the card is for: games before it count. */
  week: number;
  stats: Record<string, SleeperWeekEntry> | null | undefined;
  projections: Record<string, SleeperWeekEntry> | null | undefined;
  scoring: Record<string, number> | null | undefined;
  table?: Factor[];
}): SignalNoise | null {
  const { position, week, scoring } = input;
  if (!OPP_LABEL[position]) return null;
  const f = factorsFor(position, week - 1, input.table);
  if (!f) return null;

  let pre: Record<string, number> | null = null;
  let preWeek = 0;
  for (let w = 1; w <= 3 && !pre; w++) {
    const s = input.projections?.[String(w)]?.stats;
    if (s && (s.pts_half_ppr ?? 0) >= 5) {
      pre = s;
      preWeek = w;
    }
  }
  if (!pre) return null;

  const played: Record<string, number>[] = [];
  for (let w = 1; w < week; w++) {
    const s = input.stats?.[String(w)]?.stats;
    if (s && (s.gp ?? 0) > 0) played.push(s);
  }
  if (played.length < 3) return null;

  const E = points(pre, scoring, position);
  const E_td = tdPoints(pre, scoring);
  const E_o = opportunities(pre, position);
  if (E_o <= 0) return null;
  const A = mean(played.map((s) => points(s, scoring, position)));
  const A_td = mean(played.map((s) => tdPoints(s, scoring)));
  const A_o = mean(played.map((s) => opportunities(s, position)));

  const gap = A - E;
  const usage = ((A_o - E_o) * (E - E_td)) / E_o;
  const tds = A_td - E_td;
  const eff = gap - usage - tds;
  const believe = Math.max(0, E + f.usage * usage + f.efficiency * eff + f.touchdowns * tds + f.base);

  // Same rule the backtest graded: which part explains most of the difference.
  let verdict: SignalNoise["verdict"] = "mixed";
  if (Math.abs(gap) < 2) verdict = "on track";
  else {
    const sgn = Math.sign(gap);
    const u = usage * sgn;
    const t = tds * sgn;
    if (u >= 0.5 * Math.abs(gap) && u >= t) verdict = "usage";
    else if (t >= 0.5 * Math.abs(gap) && t > u) verdict = "touchdowns";
  }
  const ahead = gap > 0;
  const headline =
    verdict === "on track"
      ? "On track: scoring about what we expected."
      : verdict === "usage"
        ? `Mostly signal: ${ahead ? "more" : "less"} work than expected, and workload tends to stick.`
        : verdict === "touchdowns"
          ? `Mostly noise: ${ahead ? "touchdowns are doing the work" : "he's been short on touchdowns"}, and touchdowns swing a lot.`
          : "Some of each: workload, efficiency and touchdowns all moved.";

  const snapPct = (ss: Record<string, number>[]) => {
    const t = ss.reduce((a, s) => a + (s.tm_off_snp ?? 0), 0);
    return t > 0 ? Math.round((100 * ss.reduce((a, s) => a + (s.off_snp ?? 0), 0)) / t) / 100 : null;
  };

  return {
    position,
    expected: r1(E),
    expectedWeek: preWeek,
    actual: r1(A),
    games: played.length,
    believe: r1(believe),
    verdict,
    headline,
    parts: [
      { key: "usage", points: r1(usage), keeps: f.usage },
      { key: "efficiency", points: r1(eff), keeps: f.efficiency },
      { key: "touchdowns", points: r1(tds), keeps: f.touchdowns },
    ],
    usage: { label: OPP_LABEL[position], expected: r1(E_o), actual: r1(A_o) },
    tds: { expected: Math.round(tdCount(pre, position) * 100) / 100, actual: Math.round(mean(played.map((s) => tdCount(s, position))) * 100) / 100 },
    snaps: { season: snapPct(played), last3: played.length >= 4 ? snapPct(played.slice(-3)) : null },
    afterWeek: f.afterWeek,
  };
}
