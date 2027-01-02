// One-week matchup simulation and start/sit advice.
//
// A player's week is drawn as projection x a ratio taken from how real games
// compared with expectations (data/weekly-ratios.json: 16,000 games, 2018-2025).
// That keeps the real shape of fantasy weeks: most games land a bit under the
// average, a few land far above it, and duds happen.
//
// Start/sit then asks a different question from "who has the higher
// projection": which lineup gives you the best chance to WIN this matchup.
// When you're the underdog, a boom-or-bust player can be the better start even
// with a lower projection, and vice versa when you're favored.

import { createRng, type Rng } from "../rng";
import { SLOT_ELIGIBILITY } from "./simulateSeason";
import ratioData from "../../data/weekly-ratios.json";
import { weekRange, weekRatioQuantiles } from "../projections/weekly";
import { choleskyCorrelation, DEFAULT_LINKS, gameKey, linkBetween, normalCdf, normalInv, type LinkTable } from "./linkedPlayers";

/** Draw weeks from the shape for the player's position and projection size (true) or position only (the old way). */
export let WEEK_SHAPE_BY_SIZE = true;
/** For before/after comparisons in backtest scripts. */
export function setWeekShapeBySize(on: boolean) {
  WEEK_SHAPE_BY_SIZE = on;
}

/**
 * Linked players (docs/backtests/linked-players.md): teammates' and opponents' weeks move together
 * in the sim (a QB and his WR boom together; a defense does badly when the QB it faces booms).
 * Only players with `team` set are linked. Each player's own range is unchanged.
 */
export let LINKED_PLAYERS = false;
let LINKS: LinkTable = DEFAULT_LINKS;
/** For before/after comparisons in backtest scripts (and to test a link table measured without some seasons). */
export function setLinkedPlayers(on: boolean, table?: LinkTable) {
  LINKED_PLAYERS = on;
  LINKS = table ?? DEFAULT_LINKS;
}

const RATIOS = ratioData.quantiles as Record<string, number[]>;

export type WeeklyPlayer = {
  id: string;
  name?: string;
  position: string;
  /** Projected fantasy points this week, in the league's scoring. */
  projection: number;
  /**
   * His game has kicked off (or is over), so the platform has locked him where he is: a starter
   * stays in his slot and a bench player can't be moved in. Advice never suggests moving him.
   */
  locked?: boolean;
  /** Points already scored this week (league scoring), once his game has started. */
  actual?: number;
  /** His game is over: `actual` is his final score, with no range left. */
  final?: boolean;
  /** NFL team (DEF: the team itself). Needed for linked players; without it he is drawn on his own. */
  team?: string | null;
  /** This week's NFL opponent. */
  opponent?: string | null;
};

export type LineupSlot = { slot: string; player: WeeklyPlayer | null };

/** Draws one game for a player. K and DEF use a simple spread since they aren't in the game library. */
export function drawWeekScore(player: WeeklyPlayer, rng: Rng): number {
  // Game over: the score is what he scored. Game in progress: his usual range, but never below
  // what he already has (we don't know the game clock, so this is a conservative middle ground).
  if (player.actual !== undefined && player.final) return player.actual;
  if (player.actual !== undefined) return Math.max(player.actual, drawFromRange(player, rng));
  return drawFromRange(player, rng);
}

function drawFromRange(player: WeeklyPlayer, rng: Rng): number {
  // Shape by position AND projection size (docs/backtests/weekly-projections.md): better-calibrated floors and
  // ceilings than one shape per position. Falls back to the per-position library.
  const quantiles = shapeFor(player);
  const u = rng.next();
  if (quantiles) return fromQuantiles(player.projection, quantiles, u);
  // K: about +/-45% swing; DEF: about +/-75% and can go negative.
  return player.projection + normal(u, rng.next()) * spreadFor(player) * Math.max(1, player.projection);
}

function shapeFor(player: WeeklyPlayer): number[] | undefined {
  return (WEEK_SHAPE_BY_SIZE ? weekRatioQuantiles(player.position, player.projection) : null) ?? RATIOS[player.position];
}

function spreadFor(player: WeeklyPlayer): number {
  return player.position === "DEF" ? 0.75 : 0.45;
}

function fromQuantiles(projection: number, quantiles: number[], u: number): number {
  const x = u * (quantiles.length - 1);
  const i = Math.floor(x);
  const ratio = quantiles[i] + (quantiles[Math.min(i + 1, quantiles.length - 1)] - quantiles[i]) * (x - i);
  return projection * ratio;
}

/**
 * The same draws as playerWeekScores, as standard normal scores: draw k's "how good a week" before
 * it is turned into points (same seed, same random numbers, so unlinked players are unchanged).
 */
function playerWeekNormals(player: WeeklyPlayer, sims: number, seed: number | string, side: string): Float64Array {
  const rng = createRng(`${seed}|${side}|${player.id}|${player.projection}${scoreKey(player)}`);
  const quantiles = shapeFor(player);
  const out = new Float64Array(sims);
  for (let k = 0; k < sims; k++) {
    const u = rng.next();
    out[k] = quantiles ? normalInv(u) : normal(u, rng.next());
  }
  return out;
}

/** Points for a normal score z, from the player's own range (and what he has already scored). */
function scoreFromNormal(player: WeeklyPlayer, z: number): number {
  if (player.actual !== undefined && player.final) return player.actual;
  const quantiles = shapeFor(player);
  const drawn = quantiles
    ? fromQuantiles(player.projection, quantiles, Math.min(1 - 1e-12, normalCdf(z)))
    : player.projection + z * spreadFor(player) * Math.max(1, player.projection);
  return player.actual !== undefined ? Math.max(player.actual, drawn) : drawn;
}

/**
 * The lineup with the highest total projection, filling the narrowest slots first.
 *
 * `current` is the lineup set on the platform (Sleeper's `starters`: one id per
 * starting slot, in roster_positions order). When given, players whose game has
 * started (`locked`) keep the slot they're in, and locked bench players stay on
 * the bench, just as the platform enforces.
 */
export function bestProjectedLineup(players: WeeklyPlayer[], slots: readonly string[], current?: readonly (string | null)[] | null): LineupSlot[] {
  const startable = slots.filter((s) => s in SLOT_ELIGIBILITY || s === "K" || s === "DEF");
  const result: LineupSlot[] = startable.map((slot) => ({ slot, player: null }));
  const used = new Set<string>();
  const pinned = new Set<number>();
  if (current?.length) {
    for (const { index, id } of currentSlots(slots, current)) {
      const p = players.find((x) => x.id === id);
      if (p?.locked && eligible(startable[index]).includes(p.position)) {
        result[index] = { slot: startable[index], player: p };
        used.add(p.id);
        pinned.add(index);
      }
    }
    // A locked player who isn't starting can't be moved in.
    for (const p of players) if (p.locked) used.add(p.id);
  }
  const order = startable
    .map((slot, index) => ({ slot, index }))
    .filter(({ index }) => !pinned.has(index))
    .sort((a, b) => eligible(a.slot).length - eligible(b.slot).length);
  const pool = [...players].sort((a, b) => b.projection - a.projection);
  for (const { slot, index } of order) {
    const pick = pool.find((p) => !used.has(p.id) && eligible(slot).includes(p.position));
    if (pick) {
      used.add(pick.id);
      result[index] = { slot, player: pick };
    }
  }
  return result;
}

export type MatchupResult = {
  winPct: number;
  myMean: number;
  oppMean: number;
  /** 10th-90th percentile of your score. */
  myRange: [number, number];
  /** Per simulated week: did you win (1), lose (0) or tie (0.5). For paired comparisons. */
  outcomes: Float32Array;
  /** 10th-90th percentile of the opponent's score. */
  oppRange: [number, number];
};

export type MatchupOptions = { sims?: number; seed?: number | string };

/** Extra seed/cache key once a game has started (empty before, so pre-game draws are unchanged). */
function scoreKey(p: WeeklyPlayer): string {
  return p.actual === undefined ? "" : `|${p.actual}|${p.final ? "F" : "L"}`;
}

/** Every simulated week's score for one player. Draw k is the same for a player wherever he appears. */
export function playerWeekScores(player: WeeklyPlayer, sims: number, seed: number | string, side = ""): Float64Array {
  const rng = createRng(`${seed}|${side}|${player.id}|${player.projection}${scoreKey(player)}`);
  const out = new Float64Array(sims);
  for (let k = 0; k < sims; k++) out[k] = drawWeekScore(player, rng);
  return out;
}

/**
 * Simulates your starters against the opponent's. Each player's k-th draw is
 * fixed by (seed, player), so two lineups that differ by one player share
 * every other player's result, and the difference is the decision.
 */
export function simulateMatchup(
  mine: WeeklyPlayer[],
  theirs: WeeklyPlayer[],
  options: MatchupOptions & { cache?: Map<string, Float64Array> } = {}
): MatchupResult {
  const sims = options.sims ?? 10000;
  const seed = options.seed ?? 1;
  const cache = options.cache ?? new Map<string, Float64Array>();
  const scores = (p: WeeklyPlayer, side: string) => {
    const key = `${side}|${p.id}|${p.projection}${scoreKey(p)}`;
    let s = cache.get(key);
    if (!s) cache.set(key, (s = playerWeekScores(p, sims, seed, side)));
    return s;
  };
  let myCols = mine.map((p) => scores(p, "me"));
  let oppCols = theirs.map((p) => scores(p, "opp"));
  if (LINKED_PLAYERS) {
    const linked = linkedColumns([...mine.map((p) => ({ p, side: "me" })), ...theirs.map((p) => ({ p, side: "opp" }))], sims, seed, cache);
    myCols = myCols.map((c, i) => linked[i] ?? c);
    oppCols = oppCols.map((c, i) => linked[mine.length + i] ?? c);
  }
  const outcomes = new Float32Array(sims);
  const myScores = new Float64Array(sims);
  const oppScores = new Float64Array(sims);
  let myTotal = 0, oppTotal = 0, wins = 0;
  for (let k = 0; k < sims; k++) {
    let a = 0, b = 0;
    for (const c of myCols) a += c[k];
    for (const c of oppCols) b += c[k];
    const o = a > b ? 1 : a < b ? 0 : 0.5;
    outcomes[k] = o;
    wins += o;
    myTotal += a;
    oppTotal += b;
    myScores[k] = a;
    oppScores[k] = b;
  }
  const sorted = Array.from(myScores).sort((x, y) => x - y);
  const oppSorted = Array.from(oppScores).sort((x, y) => x - y);
  return {
    winPct: (wins / sims) * 100,
    myMean: myTotal / sims,
    oppMean: oppTotal / sims,
    myRange: sims ? [sorted[Math.floor(sims * 0.1)], sorted[Math.floor(sims * 0.9)]] : [0, 0],
    outcomes,
    oppRange: sims ? [oppSorted[Math.floor(sims * 0.1)], oppSorted[Math.floor(sims * 0.9)]] : [0, 0],
  };
}

/**
 * Score columns for players who share an NFL game with someone else in the matchup, drawn together
 * (Gaussian copula, link table from data/player-links.json). Entries for players drawn on their own
 * are left undefined, so their columns are exactly the independent ones. Within a game, players are
 * ordered QB, RB, WR, TE, K, DEF (then side, id): the first keeps his own draws, and swapping one
 * player only changes draws for players in his game listed after him.
 */
function linkedColumns(
  players: { p: WeeklyPlayer; side: string }[],
  sims: number,
  seed: number | string,
  cache: Map<string, Float64Array>
): (Float64Array | undefined)[] {
  const out: (Float64Array | undefined)[] = new Array(players.length);
  const games = new Map<string, number[]>();
  players.forEach(({ p }, i) => {
    if (p.actual !== undefined && p.final) return; // nothing left to draw
    const g = gameKey(p);
    if (!g) return;
    const list = games.get(g) ?? [];
    list.push(i);
    games.set(g, list);
  });
  const POS = ["QB", "RB", "WR", "TE", "K", "DEF"];
  for (const idx of games.values()) {
    if (idx.length < 2) continue;
    idx.sort((a, b) => {
      const x = players[a], y = players[b];
      return POS.indexOf(x.p.position) - POS.indexOf(y.p.position) || x.side.localeCompare(y.side) || x.p.id.localeCompare(y.p.id);
    });
    const m = idx.map((i) => idx.map((j) => (i === j ? 1 : linkBetween(players[i].p, players[j].p, LINKS))));
    if (m.every((row, i) => row.every((v, j) => i === j || v === 0))) continue;
    const L = choleskyCorrelation(m);
    const keyOf = (i: number) => `${players[i].side}|${players[i].p.id}|${players[i].p.projection}${scoreKey(players[i].p)}`;
    const normals = idx.map((i) => {
      const key = `z|${keyOf(i)}`;
      let z = cache.get(key);
      if (!z) cache.set(key, (z = playerWeekNormals(players[i].p, sims, seed, players[i].side)));
      return z;
    });
    const groupKey = idx.map(keyOf).join("+");
    idx.forEach((i, r) => {
      const key = `link|${groupKey}|${keyOf(i)}`;
      let col = cache.get(key);
      if (!col) {
        col = new Float64Array(sims);
        const row = L[r];
        for (let k = 0; k < sims; k++) {
          let z = 0;
          for (let j = 0; j <= r; j++) if (row[j] !== 0) z += row[j] * normals[j][k];
          col[k] = scoreFromNormal(players[i].p, z);
        }
        cache.set(key, col);
      }
      out[i] = col;
    });
  }
  return out;
}

/** Both sides of a matchup, each with its own range. */
export type HeadToHead = {
  /** Chance side A wins (ties count half), 0-100. */
  winPct: number;
  aMean: number;
  bMean: number;
  /** 10th-90th percentile of each side's score. */
  aRange: [number, number];
  bRange: [number, number];
};

/**
 * Side A's lineup against side B's, for showing any two teams next to each
 * other. Same draws as simulateMatchup (A plays the "me" side, B the "opp"
 * side), so A's win chance is exactly simulateMatchup(a, b).winPct.
 */
export function headToHead(a: WeeklyPlayer[], b: WeeklyPlayer[], options: MatchupOptions & { cache?: Map<string, Float64Array> } = {}): HeadToHead {
  const cache = options.cache ?? new Map<string, Float64Array>();
  const result = simulateMatchup(a, b, { ...options, cache });
  return {
    winPct: result.winPct,
    aMean: result.myMean,
    bMean: result.oppMean,
    aRange: result.myRange,
    bRange: result.oppRange,
  };
}

export type SwapOption = {
  slot: string;
  out: WeeklyPlayer;
  in: WeeklyPlayer;
  /** Change in win probability, percentage points (positive = the swap helps). */
  winDelta: number;
  /** Standard error of winDelta. */
  winDeltaSe: number;
  projectionDelta: number;
};

export type StartSitAdvice = {
  lineup: LineupSlot[];
  winPct: number;
  myMean: number;
  oppMean: number;
  myRange: [number, number];
  /** The lineup by projection alone, for comparison. */
  projectedLineupWinPct: number;
  /** Swaps the advice made away from the projection lineup. */
  changes: SwapOption[];
  /** Every one-player swap from the final lineup, best first. */
  alternatives: SwapOption[];
  /**
   * Where the projection lineup stands: underdog (< 40% to win) wants upside,
   * favored (> 60%) wants safe floors, close in between (projection rules).
   */
  stance: Stance;
};

export type Stance = "underdog" | "close" | "favored";

export function stanceFor(winPct: number): Stance {
  return winPct < 40 ? "underdog" : winPct > 60 ? "favored" : "close";
}

/**
 * What kind of swap a start/sit change is: "upside" = higher ceiling but lower
 * floor, "safer" = higher floor but lower ceiling, "better" = higher or equal
 * on both, "worse" = lower on both. Ranges as in weekRange (10th / 90th pct).
 */
export function swapStyle(out: WeeklyPlayer, into: WeeklyPlayer): "upside" | "safer" | "better" | "worse" {
  const a = weekRange(out.projection, out.position);
  const b = weekRange(into.projection, into.position);
  if (!a || !b) return into.projection >= out.projection ? "better" : "worse";
  const ceil = b.ceiling - a.ceiling, floor = b.floor - a.floor;
  if (ceil > 0 && floor < 0) return "upside";
  if (floor > 0 && ceil < 0) return "safer";
  return ceil + floor >= 0 ? "better" : "worse";
}

/**
 * Starts from the best projected lineup, then makes one-for-one swaps as long
 * as a swap raises win probability by more than noise (2 standard errors and
 * at least half a point). Returns the lineup plus every alternative swap so
 * close calls are visible.
 */
export function startSitAdvice(
  roster: WeeklyPlayer[],
  slots: readonly string[],
  opponent: WeeklyPlayer[],
  options: MatchupOptions & {
    maxChanges?: number;
    /** The lineup set on the platform (Sleeper `starters`), so players whose game has started stay put. */
    current?: readonly (string | null)[] | null;
  } = {}
): StartSitAdvice {
  const { current: setLineup, ...simOptions } = options;
  const opts = { ...simOptions, cache: new Map<string, Float64Array>() };
  let lineup = bestProjectedLineup(roster, slots, setLineup);
  const starters = (l: LineupSlot[]) => l.flatMap((s) => (s.player ? [s.player] : []));
  let current = simulateMatchup(starters(lineup), opponent, opts);
  const projectedLineupWinPct = current.winPct;
  const changes: SwapOption[] = [];

  const evaluateSwaps = (base: LineupSlot[], baseResult: MatchupResult): { option: SwapOption; lineup: LineupSlot[]; result: MatchupResult }[] => {
    const onField = new Set(starters(base).map((p) => p.id));
    // Locked players can't come off the bench (their game has started) or be benched.
    const bench = roster.filter((p) => !onField.has(p.id) && p.projection > 0 && !(setLineup?.length && p.locked));
    const out = [];
    for (let i = 0; i < base.length; i++) {
      const current = base[i].player;
      if (!current || (setLineup?.length && current.locked)) continue;
      for (const candidate of bench) {
        if (!eligible(base[i].slot).includes(candidate.position)) continue;
        const next = base.map((s, j) => (j === i ? { slot: s.slot, player: candidate } : s));
        const result = simulateMatchup(starters(next), opponent, opts);
        const { mean, se } = pairedDelta(baseResult.outcomes, result.outcomes);
        out.push({
          option: {
            slot: base[i].slot,
            out: current,
            in: candidate,
            winDelta: mean,
            winDeltaSe: se,
            projectionDelta: candidate.projection - current.projection,
          },
          lineup: next,
          result,
        });
      }
    }
    return out.sort((a, b) => b.option.winDelta - a.option.winDelta);
  };

  for (let step = 0; step < (options.maxChanges ?? 3); step++) {
    const best = evaluateSwaps(lineup, current)[0];
    if (!best || best.option.winDelta < Math.max(0.5, 2 * best.option.winDeltaSe)) break;
    changes.push(best.option);
    lineup = best.lineup;
    current = best.result;
  }

  return {
    lineup,
    winPct: current.winPct,
    myMean: current.myMean,
    oppMean: current.oppMean,
    myRange: current.myRange,
    projectedLineupWinPct,
    changes,
    alternatives: evaluateSwaps(lineup, current).map((x) => x.option),
    stance: stanceFor(projectedLineupWinPct),
  };
}

/**
 * Lines up the platform's starters with our startable slots. Sleeper lists one
 * id per starting slot (everything but BN/IR/TAXI) in roster_positions order;
 * slots we don't model (IDP and the like) are skipped.
 */
function currentSlots(slots: readonly string[], current: readonly (string | null)[]): { index: number; id: string }[] {
  const out: { index: number; id: string }[] = [];
  let starterIdx = 0, startableIdx = 0;
  for (const s of slots) {
    if (s === "BN" || s === "IR" || s === "TAXI") continue;
    const id = current[starterIdx++];
    const modeled = s in SLOT_ELIGIBILITY || s === "K" || s === "DEF";
    if (modeled) {
      if (id && id !== "0") out.push({ index: startableIdx, id });
      startableIdx++;
    }
  }
  return out;
}

function eligible(slot: string): readonly string[] {
  if (slot === "K") return ["K"];
  if (slot === "DEF") return ["DEF"];
  return SLOT_ELIGIBILITY[slot] ?? [];
}

function pairedDelta(a: Float32Array, b: Float32Array) {
  const n = Math.min(a.length, b.length);
  let sum = 0, sumSq = 0;
  for (let i = 0; i < n; i++) {
    const d = b[i] - a[i];
    sum += d;
    sumSq += d * d;
  }
  const mean = sum / n;
  const variance = n > 1 ? (sumSq - n * mean * mean) / (n - 1) : 0;
  return { mean: mean * 100, se: Math.sqrt(Math.max(0, variance) / n) * 100 };
}

// Box-Muller from two uniforms.
function normal(u1: number, u2: number): number {
  return Math.sqrt(-2 * Math.log(Math.max(1e-12, u1))) * Math.cos(2 * Math.PI * u2);
}
