// Boom and bust odds, and risk tags.
//
// Season (draft board): odds come from how players drafted at the same spot
// really finished, 2020-2025 (research/boom-bust/boom_bust.py,
// docs/backtests/boom-bust.md):
//   boom = a top-12 season at his position (top-6 for QB and TE)
//   bust = under half the points players drafted at his spot usually score
// They depend on position and where he's drafted at his position. No source we
// tested (ADP, our projections, last-season stats) reliably says WHICH players
// boom, so a risk tag only moves the odds where it pointed the same way in 5+ of
// 6 seasons; the rest are shown as information.
//
// Week (start/sit): read off the calibrated weekly range (projections/weekly.ts):
//   boom = a top-12 week at his position (top-6 QB/TE), using this week's pool
//   bust = under half his projection

import data from "../../data/boom-bust.json";
import { weekRatioQuantiles } from "./weekly";
import type { PlayerSignal } from "../draft/signals";

export type RiskTagKey = "age" | "injury_history" | "new_team" | "new_coach";
/** Inputs that can move the season odds: the risk tags plus the board's "coming off a short season" flag. */
export type OddsTagKey = RiskTagKey | "short_season" | "rookie";

type Logit = { a: number; b: number };
type TagData = {
  held: ("boom" | "bust")[];
  shift: { boom: number; bust: number };
  history: { n: number; boom: number; boom_base: number; bust: number; bust_base: number };
};
const DATA = data as unknown as {
  base: { boom: Record<string, Logit>; bust: Record<string, Logit> };
  boom_top: Record<string, number>;
  old_age: Record<string, number>;
  tags: Record<string, TagData>;
  seasons: [number, number];
};

export const BOOM_TOP: Record<string, number> = DATA.boom_top;
export const OLD_AGE: Record<string, number> = DATA.old_age;

const sigmoid = (x: number) => 1 / (1 + Math.exp(-x));
const logit = (p: number) => Math.log(Math.min(0.9999, Math.max(0.0001, p)) / (1 - Math.min(0.9999, Math.max(0.0001, p))));
const r2 = (x: number) => Math.round(x * 100) / 100;

export type BoomBust = {
  /** Chance of a boom season / week (0-1). */
  boom: number;
  /** Chance of a bust season / week (0-1). */
  bust: number;
};

export type SeasonBoomBust = BoomBust & {
  /** The odds for anyone drafted at this spot, before risk tags. */
  baseBoom: number;
  baseBust: number;
  /** Tags that moved the odds (only ones that held in 5+ of 6 seasons). */
  movedBy: OddsTagKey[];
};

/**
 * Season boom / bust odds for a player drafted as the `posRank`-th player at
 * his position (1 = first QB taken). `tags` = his risk tags; only tags whose
 * effect held in past seasons move the odds.
 */
export function seasonBoomBust(position: string, posRank: number, tags: readonly OddsTagKey[] = []): SeasonBoomBust | null {
  const b = DATA.base.boom[position];
  const u = DATA.base.bust[position];
  if (!b || !u || !(posRank >= 1)) return null;
  const lr = Math.log(posRank);
  const baseBoom = sigmoid(b.a + b.b * lr);
  const baseBust = sigmoid(u.a + u.b * lr);
  let lb = logit(baseBoom);
  let lu = logit(baseBust);
  const movedBy: OddsTagKey[] = [];
  for (const t of tags) {
    const d = DATA.tags[t];
    if (!d) continue;
    let moved = false;
    if (d.held.includes("boom")) {
      lb += d.shift.boom;
      moved = true;
    }
    if (d.held.includes("bust")) {
      lu += d.shift.bust;
      moved = true;
    }
    if (moved) movedBy.push(t);
  }
  return { boom: r2(sigmoid(lb)), bust: r2(sigmoid(lu)), baseBoom: r2(baseBoom), baseBust: r2(baseBust), movedBy };
}

/** What we know about a player for his risk tags. Missing pieces just mean no tag. */
export type RiskInfo = {
  /** Age on Sept 1 of the draft season. */
  age?: number | null;
  /** Share of his team's games he played in each of his last 3 seasons in the league, most recent first (0-1). */
  gamesShare?: (number | null)[];
  /** Changed NFL team since last season (veterans only). */
  newTeam?: boolean;
  /** His team has a new head coach. */
  newCoach?: boolean;
};

const pct = (x: number) => `${Math.round(x * 100)}%`;

function historyNote(key: RiskTagKey): string {
  const d = DATA.tags[key];
  if (!d) return "";
  const h = d.history;
  const [s0, s1] = DATA.seasons;
  const moved = d.held.length > 0;
  const parts = `In ${s0}-${s1}, ${h.n} drafted players with this tag boomed ${pct(h.boom)} of the time (players drafted at the same spots: ${pct(h.boom_base)}) and busted ${pct(h.bust)} (vs ${pct(h.bust_base)}).`;
  return moved
    ? `${parts} That held in 5+ of 6 seasons, so it moves his ${d.held.join(" and ")} odds.`
    : `${parts} It didn't hold season to season, so it doesn't change his odds.`;
}

/**
 * Risk tags: age, injury history, new team, new head coach. A missed game
 * counts the same whatever the reason (the data has no injury reports), so
 * "injury history" = missed 3+ games in at least 2 of his last 3 seasons.
 */
export function riskTags(position: string, info: RiskInfo): { keys: RiskTagKey[]; tags: PlayerSignal[] } {
  const keys: RiskTagKey[] = [];
  const tags: PlayerSignal[] = [];
  const add = (key: RiskTagKey, label: string, why: string) => {
    keys.push(key);
    tags.push({ key: `risk-${key}`, label, tone: "bad", why: `${why} ${historyNote(key)}`.trim() });
  };
  const old = OLD_AGE[position];
  if (old !== undefined && typeof info.age === "number" && info.age >= old)
    add("age", `Age ${Math.floor(info.age)}`, `${Math.floor(info.age)} at the start of the season; ${position}s usually start to decline around ${old}.`);
  const g = (info.gamesShare ?? []).slice(0, 3).filter((x): x is number => typeof x === "number");
  const missedSeasons = g.filter((x) => x < 14 / 17 + 1e-9).length;
  if (missedSeasons >= 2)
    add("injury_history", "Missed time", `Missed 3+ games in ${missedSeasons} of his last ${g.length} seasons.`);
  if (info.newTeam) add("new_team", "New team", "Plays for a new team this season.");
  if (info.newCoach) add("new_coach", "New head coach", "His team has a new head coach.");
  return { keys, tags };
}

// ------------------------------------------------------------------ weekly

/** Chance the week lands at or above `points`, from the calibrated weekly range. */
export function weekChanceAtLeast(projection: number, position: string, points: number): number | null {
  if (!(projection > 0)) return projection === 0 ? (points <= 0 ? 1 : 0) : null;
  const q = weekRatioQuantiles(position, projection);
  if (!q) return null;
  const x = points / projection;
  if (x <= q[0]) return 1;
  if (x > q[100]) return 0;
  // q is the 0%..100% quantiles of actual / projected: interpolate the CDF.
  for (let i = 1; i <= 100; i++) {
    if (x <= q[i]) {
      const span = q[i] - q[i - 1];
      const f = span > 0 ? (x - q[i - 1]) / span : 1;
      return Math.max(0, Math.min(1, 1 - (i - 1 + f) / 100));
    }
  }
  return 0;
}

/**
 * The score a top-12 week (top-6 for QB/TE) takes at each position this week:
 * the number of points where, across everyone's range, about 12 (or 6) players
 * are expected to score at least that much.
 */
export function weekBoomThresholds(players: readonly { projection: number; position: string }[]): Record<string, number> {
  const out: Record<string, number> = {};
  const byPos = new Map<string, number[]>();
  for (const p of players) if (p.projection > 0 && BOOM_TOP[p.position]) byPos.set(p.position, [...(byPos.get(p.position) ?? []), p.projection]);
  for (const [pos, projs] of byPos) {
    const top = BOOM_TOP[pos];
    if (projs.length < top) continue;
    const expected = (t: number) => projs.reduce((s, x) => s + (weekChanceAtLeast(x, pos, t) ?? 0), 0);
    let lo = 0;
    let hi = Math.max(...projs) * 4 + 10;
    for (let k = 0; k < 40; k++) {
      const mid = (lo + hi) / 2;
      if (expected(mid) > top) lo = mid;
      else hi = mid;
    }
    out[pos] = Math.round(((lo + hi) / 2) * 10) / 10;
  }
  return out;
}

/** This week's boom (score at least `boomAt`) and bust (under half his projection) odds. */
export function weekBoomBust(projection: number, position: string, boomAt: number | undefined): BoomBust | null {
  if (!(projection > 0)) return null;
  const bust = weekChanceAtLeast(projection, position, projection * 0.5);
  const boom = boomAt === undefined ? null : weekChanceAtLeast(projection, position, boomAt);
  if (bust === null || boom === null) return null;
  return { boom: r2(boom), bust: r2(1 - bust) };
}
