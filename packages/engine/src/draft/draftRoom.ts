// Draft Room: the mock draft and pick recommender, built on the same player
// values as the keeper and trade tools.
//
// The recommendation works like the original app's Draft Room: for each
// realistic candidate, draft him, then play out the rest of the draft many
// times (opponents pick with their real tendencies, you keep drafting the
// best fit), and compare how good your finished starting lineup is. Every
// candidate sees the same random draws (common random numbers), so the gap
// between two candidates reflects the decision, not luck. The same rollouts
// tell us how often each player is still there at your next pick.

import { createRng, type Rng } from "../rng";
import { bestProjectedLineup, type WeeklyPlayer } from "../season/matchup";
import { SLOT_ELIGIBILITY } from "../season/simulateSeason";
import type { PlayerSignal } from "./signals";
import type { SeasonBoomBust } from "../projections/boomBust";
import { pickForManager, pickWeights, PICK_MODEL, type ManagerProfile, type RankingRow } from "./mockDraftEngine";

export type RoomPlayer = RankingRow & {
  id: string;
  team: string | null;
  /** Projected points per game, in the league's scoring. */
  weekly: number;
  /** Season points above a replacement starter at his position (the keeper/trade value). */
  value: number;
  /** Tier within his position on the draft board (1 = best; draft/signals.ts). */
  tier?: number;
  /** Draft-board flags (draft/signals.ts): explain and break ties, never change value. */
  signals?: PlayerSignal[];
  /** Season boom / bust odds from his draft spot and risk tags (projections/boomBust.ts). Display only. */
  boomBust?: SeasonBoomBust;
  /** Injury status and latest practice report (web lib/injuries.ts). Display only: never changes value or order. */
  injury?: { status: string | null; bodyPart: string | null; notes: string | null; practice: { week: number; level: "DNP" | "LP" | "FP"; injury: string | null; gameStatus: string | null } | null };
};

export type RoomPick = { overall: number; round: number; teamId: string };

const LATE_ONLY = new Set(["K", "DEF"]);
const BENCH_WEIGHT = 0.25;
const BENCH_COUNT = 5;

function slotPositions(slot: string): readonly string[] {
  if (slot === "K" || slot === "DEF") return [slot];
  return SLOT_ELIGIBILITY[slot] ?? [];
}

function isStartingSlot(slot: string) {
  return slotPositions(slot).length > 0;
}

/**
 * Replacement level per position, in points per game: the first player past
 * the league's starters (12 teams x 1 QB -> the 13th QB). Flex spots count
 * toward the positions that usually fill them.
 */
export function replacementLevels(players: { position: string | null; weekly: number }[], slots: readonly string[], teams: number) {
  const FLEX_SHARE: Record<string, Record<string, number>> = {
    FLEX: { RB: 0.45, WR: 0.45, TE: 0.1 },
    WRRB_FLEX: { RB: 0.5, WR: 0.5 },
    REC_FLEX: { WR: 0.8, TE: 0.2 },
    SUPER_FLEX: { QB: 0.8, RB: 0.1, WR: 0.1 },
  };
  const starters: Record<string, number> = {};
  for (const slot of slots) {
    if (FLEX_SHARE[slot]) for (const [pos, share] of Object.entries(FLEX_SHARE[slot])) starters[pos] = (starters[pos] ?? 0) + share;
    else if (isStartingSlot(slot)) starters[slot] = (starters[slot] ?? 0) + 1;
  }
  const byPos = new Map<string, number[]>();
  for (const p of players) {
    const pos = p.position ?? "?";
    if (!byPos.has(pos)) byPos.set(pos, []);
    byPos.get(pos)!.push(p.weekly);
  }
  const out: Record<string, number> = {};
  for (const [pos, list] of byPos) {
    list.sort((a, b) => b - a);
    const n = Math.max(1, Math.round((starters[pos] ?? 0) * teams) + 1);
    out[pos] = list[Math.min(list.length - 1, n - 1)] ?? 0;
  }
  return out;
}

/**
 * How good a roster is, in points per game: its best starting lineup (an empty
 * spot counts as a replacement-level player off waivers) plus a little credit
 * for bench depth.
 */
export function rosterScore(roster: readonly RoomPlayer[], slots: readonly string[], replacement: Record<string, number>): number {
  const players: WeeklyPlayer[] = roster.map((p) => ({ id: p.id, position: p.position ?? "?", projection: p.weekly }));
  slots.forEach((slot, i) => {
    const positions = slotPositions(slot);
    if (!positions.length) return;
    const best = positions.reduce((a, b) => ((replacement[b] ?? 0) > (replacement[a] ?? 0) ? b : a));
    players.push({ id: `~repl${i}`, position: best, projection: replacement[best] ?? 0 });
  });
  const lineup = bestProjectedLineup(players, slots);
  const used = new Set<string>();
  let total = 0;
  for (const s of lineup) {
    if (!s.player) continue;
    used.add(s.player.id);
    total += s.player.projection;
  }
  // Bench depth: how far above waiver level a backup is, counted in full for
  // positions that can also fill a flex spot and half for a backup QB or TE
  // who only plays when the starter is out.
  const flexible = new Set(slots.filter((s) => s.includes("FLEX")).flatMap((s) => [...slotPositions(s)]));
  const bench = roster
    .filter((p) => !used.has(p.id) && !LATE_ONLY.has(p.position ?? ""))
    .map((p) => Math.max(0, p.weekly - (replacement[p.position ?? ""] ?? 0) * 0.85) * (flexible.has(p.position ?? "") ? 1 : 0.5))
    .sort((a, b) => b - a)
    .slice(0, BENCH_COUNT);
  return total + BENCH_WEIGHT * bench.reduce((a, b) => a + b, 0);
}

/** Players a team would consider this round: kickers and defenses only near the end, and only one of each. */
function considered(available: readonly RoomPlayer[], roster: readonly RoomPlayer[], round: number, rounds: number) {
  const late = round > rounds - 3;
  const has = new Set(roster.map((p) => p.position));
  const pool = available.filter((p) => !LATE_ONLY.has(p.position ?? "") || (late && !has.has(p.position)));
  return pool.length ? pool : [...available];
}

/** An opponent's pick: the league's market order, bent by this manager's real drafting habits. */
export function opponentPick(
  available: readonly RoomPlayer[],
  roster: readonly RoomPlayer[],
  profile: ManagerProfile | null,
  round: number,
  rounds: number,
  rng: Rng
): RoomPlayer {
  const counts: Record<string, number> = {};
  for (const p of roster) counts[p.position ?? "?"] = (counts[p.position ?? "?"] ?? 0) + 1;
  return pickForManager(considered(available, roster, round, rounds), profile, round, counts, rng) as RoomPlayer;
}

/** The chance of each player being an opponent's pick (same model as opponentPick), for backtests. */
export function opponentPickProbabilities(
  available: readonly RoomPlayer[],
  roster: readonly RoomPlayer[],
  profile: ManagerProfile | null,
  round: number,
  rounds: number,
  model = PICK_MODEL
): Map<string, number> {
  const counts: Record<string, number> = {};
  for (const p of roster) counts[p.position ?? "?"] = (counts[p.position ?? "?"] ?? 0) + 1;
  const { pool, weights } = pickWeights(considered(available, roster, round, rounds), profile, round, counts, model);
  const total = weights.reduce((a, b) => a + b, 0) || 1;
  return new Map(pool.map((p, i) => [(p as RoomPlayer).id, weights[i] / total]));
}

/** Points per game this player adds to a roster right now. */
export function starterImpact(player: RoomPlayer, roster: readonly RoomPlayer[], slots: readonly string[], replacement: Record<string, number>) {
  return rosterScore([...roster, player], slots, replacement) - rosterScore(roster, slots, replacement);
}

/** Your own later picks in a rollout: the player who improves your roster most, ties to the better value. */
export function bestFitPick(
  available: readonly RoomPlayer[],
  roster: readonly RoomPlayer[],
  slots: readonly string[],
  replacement: Record<string, number>,
  round: number,
  rounds: number,
  depth = 24
): RoomPlayer {
  const pool = considered(available, roster, round, rounds).slice(0, depth);
  const base = rosterScore(roster, slots, replacement);
  let best = pool[0];
  let bestScore = -Infinity;
  for (const p of pool) {
    const s = rosterScore([...roster, p], slots, replacement) - base + p.value * 1e-4;
    if (s > bestScore) {
      bestScore = s;
      best = p;
    }
  }
  return best;
}

export type RecommendInput = {
  /** Players still on the board, best market rank first. */
  available: readonly RoomPlayer[];
  /** Every team's roster so far (keepers included), by team id. */
  rosters: Record<string, readonly RoomPlayer[]>;
  /** The picks still to be made, starting with yours (keeper picks already removed). */
  picks: readonly RoomPick[];
  userTeam: string;
  profiles: Record<string, ManagerProfile | null>;
  slots: readonly string[];
  rounds: number;
  replacement: Record<string, number>;
  candidates?: number;
  rollouts?: number;
  seed?: number | string;
};

export type CandidateOutcome = {
  player: RoomPlayer;
  /** Average points per game of your finished roster (starters + a little bench) when you take him now. */
  finalScore: number;
  /** The same in your worst 10% of draft completions. */
  downside: number;
  /** Points per game he adds to your roster right now. */
  impact: number;
  /** Chance he's still on the board at your next pick if you pass on him (null when you have no next pick). */
  survival: number | null;
};

export type Recommendation = {
  results: CandidateOutcome[];
  nextPick: RoomPick | null;
  rollouts: number;
};

function candidatePool(input: RecommendInput, limit: number): RoomPlayer[] {
  const { available, rosters, userTeam, slots, replacement, rounds, picks } = input;
  const roster = rosters[userTeam] ?? [];
  const round = picks[0]?.round ?? 1;
  const pool = considered(available, roster, round, rounds).slice(0, 40);
  const scored = pool.map((p) => ({ p, gain: starterImpact(p, roster, slots, replacement) }));
  const chosen: RoomPlayer[] = [];
  const add = (p: RoomPlayer | undefined) => {
    if (p && !chosen.includes(p) && chosen.length < limit) chosen.push(p);
  };
  // Biggest immediate upgrades, the best player at each main position, then the best on the board.
  [...scored].sort((a, b) => b.gain - a.gain).slice(0, Math.ceil(limit / 2)).forEach((s) => add(s.p));
  for (const pos of ["RB", "WR", "QB", "TE"]) add(pool.find((p) => p.position === pos));
  pool.slice(0, 3).forEach(add);
  for (const s of [...scored].sort((a, b) => b.gain - a.gain)) add(s.p);
  return chosen;
}

/** Plays out the rest of the draft after `first` is taken by the user. Returns the user's final roster and the board at the user's next pick. */
function rollout(input: RecommendInput, first: RoomPlayer, rng: Rng, nextIndex: number) {
  const { picks, userTeam, profiles, slots, replacement, rounds } = input;
  const available = input.available.filter((p) => p !== first);
  const rosters: Record<string, RoomPlayer[]> = {};
  for (const [id, r] of Object.entries(input.rosters)) rosters[id] = [...r];
  rosters[userTeam] = [...(rosters[userTeam] ?? []), first];
  let atNext: Set<string> | null = null;
  for (let i = 1; i < picks.length && available.length; i++) {
    const pick = picks[i];
    if (i === nextIndex) atNext = new Set(available.map((p) => p.id));
    const roster = (rosters[pick.teamId] ??= []);
    const chosen =
      pick.teamId === userTeam
        ? bestFitPick(available, roster, slots, replacement, pick.round, rounds)
        : opponentPick(available, roster, profiles[pick.teamId] ?? null, pick.round, rounds, rng);
    roster.push(chosen);
    available.splice(available.indexOf(chosen), 1);
  }
  return { roster: rosters[userTeam], atNext };
}

/**
 * Ranks the realistic candidates at your pick by how good your roster ends up
 * after the whole draft plays out, many times over.
 */
export function recommendPick(input: RecommendInput): Recommendation {
  const rollouts = input.rollouts ?? 40;
  const { userTeam, slots, replacement, picks } = input;
  const nextIndex = picks.findIndex((p, i) => i > 0 && p.teamId === userTeam);
  const nextPick = nextIndex > 0 ? picks[nextIndex] : null;
  const candidates = candidatePool(input, input.candidates ?? 8);
  const roster = input.rosters[userTeam] ?? [];

  const scores = new Map<RoomPlayer, number[]>();
  const seen = new Map<RoomPlayer, { there: number; total: number }>();
  for (const c of candidates) {
    scores.set(c, []);
    seen.set(c, { there: 0, total: 0 });
  }
  for (const c of candidates) {
    for (let r = 0; r < rollouts; r++) {
      const rng = createRng(`${input.seed ?? "room"}|${r}`);
      const { roster: final, atNext } = rollout(input, c, rng, nextIndex);
      scores.get(c)!.push(rosterScore(final, slots, replacement));
      if (atNext) {
        for (const other of candidates) {
          if (other === c) continue;
          const s = seen.get(other)!;
          s.total += 1;
          if (atNext.has(other.id)) s.there += 1;
        }
      }
    }
  }

  const results = candidates.map((c) => {
    const list = [...scores.get(c)!].sort((a, b) => a - b);
    const mean = list.reduce((a, b) => a + b, 0) / Math.max(1, list.length);
    const s = seen.get(c)!;
    return {
      player: c,
      finalScore: mean,
      downside: list[Math.floor(list.length * 0.1)] ?? mean,
      impact: starterImpact(c, roster, slots, replacement),
      survival: nextPick && s.total ? s.there / s.total : null,
    };
  });
  results.sort((a, b) => b.finalScore - a.finalScore);
  return { results, nextPick, rollouts };
}

/**
 * One draft order from each team's slot odds (row = team, column = slot).
 * Fills slot 1 first, drawing among the teams still unplaced in proportion to
 * their odds for that slot. Returns team indexes by slot.
 */
export function sampleDraftOrder(slotOdds: readonly (readonly number[])[], rng: Rng): number[] {
  const n = slotOdds.length;
  const left = new Set(Array.from({ length: n }, (_, i) => i));
  const order: number[] = [];
  for (let slot = 0; slot < n; slot++) {
    const teams = [...left];
    const weights = teams.map((t) => Math.max(1e-9, slotOdds[t][slot] ?? 0));
    let u = rng.next() * weights.reduce((a, b) => a + b, 0);
    let pick = teams[teams.length - 1];
    for (let i = 0; i < teams.length; i++) {
      u -= weights[i];
      if (u <= 0) {
        pick = teams[i];
        break;
      }
    }
    order.push(pick);
    left.delete(pick);
  }
  return order;
}

/**
 * Every pick of a snake draft. `bySlot` is the team id in each draft slot;
 * `ownerOf(round, originalTeam)` returns who owns that pick after trades.
 */
export function snakePicks(bySlot: readonly string[], rounds: number, ownerOf: (round: number, original: string) => string = (_r, t) => t): (RoomPick & { original: string })[] {
  const picks: (RoomPick & { original: string })[] = [];
  const n = bySlot.length;
  for (let round = 1; round <= rounds; round++) {
    for (let i = 0; i < n; i++) {
      const original = round % 2 === 1 ? bySlot[i] : bySlot[n - 1 - i];
      picks.push({ overall: (round - 1) * n + i + 1, round, teamId: ownerOf(round, original), original });
    }
  }
  return picks;
}

export type AvailabilityInput = {
  /** Players still on the board, best market rank first. */
  available: readonly RoomPlayer[];
  /** Every team's roster so far (keepers included), by team id. */
  rosters: Record<string, readonly RoomPlayer[]>;
  /** The picks still to be made, starting with the one on the clock (keeper picks already removed). */
  picks: readonly RoomPick[];
  userTeam: string;
  profiles: Record<string, ManagerProfile | null>;
  rounds: number;
  rollouts?: number;
  seed?: number | string;
};

export type Availability = {
  /** Your next pick, or null when you have none left. */
  pick: RoomPick | null;
  /** Picks other teams make before it. */
  picksBefore: number;
  /** Player id -> chance he's still on the board when your pick comes up. */
  chance: Map<string, number>;
};

/**
 * Chance each player is still there at your next pick: the opponents ahead of
 * you pick with their real habits, many times over. Used on draft day while
 * you wait for your turn.
 */
export function availabilityAtNextPick(input: AvailabilityInput): Availability {
  const rollouts = input.rollouts ?? 200;
  const { picks, userTeam, profiles, rounds } = input;
  const at = picks.findIndex((p) => p.teamId === userTeam);
  const chance = new Map<string, number>();
  if (at < 0) return { pick: null, picksBefore: 0, chance };
  const ahead = picks.slice(0, at);
  if (!ahead.length) {
    for (const p of input.available) chance.set(p.id, 1);
    return { pick: picks[at], picksBefore: 0, chance };
  }
  const gone = new Map<string, number>();
  for (let r = 0; r < rollouts; r++) {
    const rng = createRng(`${input.seed ?? "avail"}|${r}`);
    const available = [...input.available];
    const rosters: Record<string, RoomPlayer[]> = {};
    for (const pick of ahead) {
      if (!available.length) break;
      const roster = (rosters[pick.teamId] ??= [...(input.rosters[pick.teamId] ?? [])]);
      const chosen = opponentPick(available, roster, profiles[pick.teamId] ?? null, pick.round, rounds, rng);
      roster.push(chosen);
      available.splice(available.indexOf(chosen), 1);
      gone.set(chosen.id, (gone.get(chosen.id) ?? 0) + 1);
    }
  }
  for (const p of input.available) chance.set(p.id, 1 - (gone.get(p.id) ?? 0) / rollouts);
  return { pick: picks[at], picksBefore: ahead.length, chance };
}
