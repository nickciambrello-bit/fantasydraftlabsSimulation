import { defaultRng, type Rng } from "../rng";

// Client-side port of the same pick-selection logic used by the Modal
// simulation engine (see app.py's pick_for_manager). Ported to run
// instantly in the browser during an interactive mock draft, instead of
// round-tripping to Modal for every single pick.

export type RankingRow = {
  rank: number;
  name: string;
  position: string | null;
  sleeper_player_id: string | null;
};

export type ManagerProfile = {
  key: string;
  name: string;
  early: Record<string, number>;
  mid: Record<string, number>;
  late: Record<string, number>;
  keeper_rounds: number[];
  reach_bias?: Record<string, number>;
  /** League-wide picks by position and round bucket (all managers), so a habit can be measured against the league. */
  baseline?: { early: Record<string, number>; mid: Record<string, number>; late: Record<string, number> };
};

/**
 * How opponents pick (tuned on the league's real drafts, see
 * docs/backtests/opponent-picks.md):
 * - rankDecay: how fast interest drops down the market order (smaller = more chalk);
 * - prefPower: how strongly a manager's position habits bend that order (0 = ignore);
 * - prefSmoothing: pseudo-picks added to every position, so thin history counts less;
 * - relativeToLeague: measure habits against the league's own mix instead of raw counts;
 * - poolSize: how many players at the top of the board a manager considers.
 */
export const PICK_MODEL = { rankDecay: 45, prefPower: 0.5, prefSmoothing: 3, relativeToLeague: false, poolSize: 160 };
/** How far the default board (Sleeper projections) is bent toward the league's positional draft curve: 0 = value order, 1 = curve. */
export const LEAGUE_CURVE_BLEND = 0.75;
const POSITIONS = ["QB", "RB", "WR", "TE", "K", "DEF"];

export const SOFT_POSITION_CAPS: Record<string, number> = {
  QB: 3, RB: 7, WR: 7, TE: 3, K: 2, DEF: 2,
};

export function roundBucket(round: number): "early" | "mid" | "late" {
  if (round <= 3) return "early";
  if (round <= 8) return "mid";
  return "late";
}

export function buildPickOrder(leagueSize: number, rounds: number, draftType: string): number[] {
  const order: number[] = [];
  for (let r = 1; r <= rounds; r++) {
    const seats = Array.from({ length: leagueSize }, (_, i) => i + 1);
    if (draftType === "snake" && r % 2 === 0) seats.reverse();
    order.push(...seats);
  }
  return order;
}

// Weighted-random pick: rank-based desirability (exponential decay) x this
// manager's positional tendency in this round-bucket x a soft cap penalty
// once they've drafted a lot of one position already.
export function pickWeights(
  available: readonly RankingRow[],
  profile: ManagerProfile | null,
  round: number,
  draftedCounts: Record<string, number>,
  model = PICK_MODEL
): { pool: RankingRow[]; weights: number[] } {
  const pool = available.slice(0, model.poolSize ?? 40);
  const bucket = roundBucket(round);
  const counts = profile ? profile[bucket] : {};
  const total = Object.values(counts).reduce((a, b) => a + b, 0);
  const base = model.relativeToLeague ? profile?.baseline?.[bucket] : undefined;
  const baseTotal = base ? Object.values(base).reduce((a, b) => a + b, 0) : 0;
  const s = model.prefSmoothing;
  const pref = (pos: string) => {
    if (!profile || model.prefPower === 0) return 1;
    let share = ((counts[pos] ?? 0) + s) / (total + s * POSITIONS.length);
    if (base) share /= ((base[pos] ?? 0) + s) / (baseTotal + s * POSITIONS.length);
    return Math.pow(share, model.prefPower);
  };
  const weights = pool.map((player) => {
    const pos = player.position ?? "UNKNOWN";
    const reachBias = profile?.reach_bias?.[pos] ?? 0;
    const effectiveRank = Math.max(1, player.rank - reachBias);
    const rankScore = Math.exp(-(effectiveRank - 1) / model.rankDecay);
    const cap = SOFT_POSITION_CAPS[pos];
    const capPenalty = cap !== undefined && (draftedCounts[pos] ?? 0) >= cap ? 0.05 : 1.0;
    return rankScore * pref(pos) * capPenalty;
  });
  return { pool, weights };
}

export function pickForManager(
  available: RankingRow[],
  profile: ManagerProfile | null,
  round: number,
  draftedCounts: Record<string, number>,
  rng: Rng = defaultRng
): RankingRow {
  const { pool, weights } = pickWeights(available, profile, round, draftedCounts);
  const total = weights.reduce((a, b) => a + b, 0);
  let r = rng.next() * total;
  for (let i = 0; i < pool.length; i++) {
    r -= weights[i];
    if (r <= 0) return pool[i];
  }
  return pool[pool.length - 1];
}

/**
 * The league's own positional draft curve: for each position, the average
 * overall pick (counting non-keeper picks only) at which the 1st, 2nd, 3rd...
 * player at that position went in the league's past drafts. Input: each past
 * draft's non-keeper picks in order, as positions.
 */
export function positionPickCurve(drafts: readonly (readonly (string | null)[])[]): Record<string, number[]> {
  const sums: Record<string, { total: number; n: number }[]> = {};
  for (const picks of drafts) {
    const seen: Record<string, number> = {};
    picks.forEach((pos, i) => {
      if (!pos) return;
      const k = seen[pos] ?? 0;
      seen[pos] = k + 1;
      const list = (sums[pos] ??= []);
      list[k] ??= { total: 0, n: 0 };
      list[k].total += i + 1;
      list[k].n += 1;
    });
  }
  const out: Record<string, number[]> = {};
  for (const [pos, list] of Object.entries(sums)) {
    const curve: number[] = [];
    for (const x of list) {
      const v = x.total / x.n;
      // Keep the curve rising even where only a few drafts went that deep.
      curve.push(Math.max(v, (curve[curve.length - 1] ?? 0) + 0.5));
    }
    out[pos] = curve;
  }
  return out;
}

/**
 * Re-orders a board (best value first) toward how this league actually
 * drafts: each player's spot is a blend of his value rank and the pick at
 * which the league usually takes that position rank (the 5th-best QB goes
 * where the league's 5th QB usually goes). blend 0 = value order, 1 = curve.
 * Returns new player objects with `rank` renumbered.
 */
export function leagueMarketOrder<T extends RankingRow>(players: readonly T[], curve: Record<string, number[]>, blend: number): T[] {
  if (blend <= 0 || !Object.keys(curve).length) return players.map((p, i) => ({ ...p, rank: i + 1 }));
  const seen: Record<string, number> = {};
  const scored = players.map((p, i) => {
    const pos = p.position ?? "?";
    const k = seen[pos] ?? 0;
    seen[pos] = k + 1;
    const c = curve[pos];
    let expected = i + 1;
    if (c?.length) {
      const last = c[c.length - 1];
      expected = k < c.length ? c[k] : last + (k - c.length + 1) * Math.max(1, last / c.length);
    } else expected = players.length + i;
    return { p, key: blend * expected + (1 - blend) * (i + 1), i };
  });
  scored.sort((a, b) => a.key - b.key || a.i - b.i);
  return scored.map((s, i) => ({ ...s.p, rank: i + 1 }));
}
