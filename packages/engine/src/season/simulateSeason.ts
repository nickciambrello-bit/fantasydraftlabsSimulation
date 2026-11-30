// Player-level season simulation.
//
// Each run draws a full season for every rostered player (see drawSeason),
// sets each team's lineup every week from what managers know beforehand
// (who is playing and how good each player is expected to be), scores the
// lineup with what actually happened in the draw, plays the schedule, seeds
// the playoffs and plays the bracket.
//
// Every player's draw in run k comes from its own generator seeded by
// (seed, k, player id). So two scenarios that differ by one player share
// every other player's outcomes, and the difference between them is the
// decision, not noise (common random numbers).

import { createRng } from "../rng";
import { drawSeason, type PlayerOutlook } from "../projections/outlook";

/** Which positions each Sleeper roster slot accepts. K and DEF aren't modeled yet. */
export const SLOT_ELIGIBILITY: Record<string, readonly string[]> = {
  QB: ["QB"],
  RB: ["RB"],
  WR: ["WR"],
  TE: ["TE"],
  FLEX: ["RB", "WR", "TE"],
  WRRB_FLEX: ["RB", "WR"],
  REC_FLEX: ["WR", "TE"],
  SUPER_FLEX: ["QB", "RB", "WR", "TE"],
};

const SEASON_WEEKS = 17;

export type SeasonTeam = { id: string; players: PlayerOutlook[] };

export type SeasonOptions = {
  /** Sleeper-style roster_positions; slots we don't model (K, DEF, BN, IR) are ignored. */
  slots: readonly string[];
  /** schedule[week] = list of [teamIndex, teamIndex] games. Defaults to a round robin. */
  schedule?: [number, number][][];
  regularSeasonWeeks?: number;
  playoffTeams?: number;
  sims?: number;
  seed?: number | string;
};

export type TeamSeasonResult = {
  id: string;
  meanWins: number;
  meanPointsPerWeek: number;
  playoffPct: number;
  titlePct: number;
  /** seedPct[i] = share of runs finishing as seed i+1. */
  seedPct: number[];
};

export type SeasonResult = {
  sims: number;
  teams: TeamSeasonResult[];
  /** Per run, per team: made playoffs (1/0). Used for paired comparisons. */
  madePlayoffs: Uint8Array[];
  /** Per run, per team: won the title (1/0). */
  wonTitle: Uint8Array[];
};

export function simulateSeason(teams: SeasonTeam[], options: SeasonOptions): SeasonResult {
  const regularWeeks = options.regularSeasonWeeks ?? 14;
  const playoffTeams = Math.min(options.playoffTeams ?? 6, teams.length);
  const sims = options.sims ?? 2000;
  const seed = options.seed ?? 1;
  const slots = options.slots.filter((s) => s in SLOT_ELIGIBILITY);
  const schedule = options.schedule ?? roundRobin(teams.length, regularWeeks);
  const playoffRounds = Math.ceil(Math.log2(Math.max(1, playoffTeams)));

  const wins = new Float64Array(teams.length);
  const points = new Float64Array(teams.length);
  const playoffs = new Float64Array(teams.length);
  const titles = new Float64Array(teams.length);
  const seeds = teams.map(() => new Float64Array(teams.length));
  const madePlayoffs: Uint8Array[] = [];
  const wonTitle: Uint8Array[] = [];

  // Lineup order: fill the narrowest slots first so flex spots get leftovers.
  const slotOrder = [...slots].sort((a, b) => SLOT_ELIGIBILITY[a].length - SLOT_ELIGIBILITY[b].length);

  for (let run = 0; run < sims; run++) {
    const draws = teams.map((team) =>
      team.players.map((p) => drawSeason(p, createRng(`${seed}|${run}|${p.id}`)))
    );
    // Seasons hold 17 weeks; a longer schedule wraps around.
    const weekScore = (t: number, week: number) =>
      lineupScore(teams[t].players, draws[t], week % SEASON_WEEKS, slotOrder);

    const runWins = new Float64Array(teams.length);
    const runPoints = new Float64Array(teams.length);
    for (let week = 0; week < regularWeeks; week++) {
      const scores = teams.map((_, t) => weekScore(t, week));
      for (let t = 0; t < teams.length; t++) runPoints[t] += scores[t];
      for (const [a, b] of schedule[week % schedule.length]) {
        if (scores[a] > scores[b]) runWins[a] += 1;
        else if (scores[b] > scores[a]) runWins[b] += 1;
        else { runWins[a] += 0.5; runWins[b] += 0.5; }
      }
    }

    const standings = teams
      .map((_, t) => t)
      .sort((a, b) => runWins[b] - runWins[a] || runPoints[b] - runPoints[a]);
    standings.forEach((t, place) => (seeds[t][place] += 1));

    const made = new Uint8Array(teams.length);
    const won = new Uint8Array(teams.length);
    let bracket = standings.slice(0, playoffTeams);
    bracket.forEach((t) => (made[t] = 1));

    // Seeded bracket: top seeds get byes when the field isn't a power of two.
    let week = regularWeeks;
    for (let round = 0; round < playoffRounds && bracket.length > 1; round++) {
      const slotsThisRound = 2 ** (playoffRounds - round);
      const byes = slotsThisRound - bracket.length;
      const advancing = bracket.slice(0, byes);
      const playing = bracket.slice(byes);
      for (let i = 0; i < playing.length / 2; i++) {
        const hi = playing[i];
        const lo = playing[playing.length - 1 - i];
        const a = weekScore(hi, week);
        const b = weekScore(lo, week);
        advancing.push(b > a ? lo : hi);
      }
      bracket = advancing.sort((x, y) => standings.indexOf(x) - standings.indexOf(y));
      week++;
    }
    if (bracket.length >= 1) won[bracket[0]] = 1;

    for (let t = 0; t < teams.length; t++) {
      wins[t] += runWins[t];
      points[t] += runPoints[t];
      playoffs[t] += made[t];
      titles[t] += won[t];
    }
    madePlayoffs.push(made);
    wonTitle.push(won);
  }

  return {
    sims,
    teams: teams.map((team, t) => ({
      id: team.id,
      meanWins: wins[t] / sims,
      meanPointsPerWeek: points[t] / sims / regularWeeks,
      playoffPct: (playoffs[t] / sims) * 100,
      titlePct: (titles[t] / sims) * 100,
      seedPct: Array.from(seeds[t], (c) => (c / sims) * 100),
    })),
    madePlayoffs,
    wonTitle,
  };
}

/**
 * Best lineup a manager would set this week: among players who play, start
 * the highest expected scorers (not the ones who happen to score most in the
 * draw, which nobody knows in advance). Returns the points that lineup scored.
 */
export function lineupScore(
  players: PlayerOutlook[],
  seasons: Float64Array[],
  week: number,
  slotOrder: readonly string[]
): number {
  const available = players
    .map((p, i) => ({ p, score: seasons[i][week] }))
    .filter((x) => x.score !== undefined && !Number.isNaN(x.score))
    .sort((a, b) => b.p.perGame - a.p.perGame);
  const used = new Set<number>();
  let total = 0;
  for (const slot of slotOrder) {
    const eligible = SLOT_ELIGIBILITY[slot];
    const pick = available.findIndex((x, i) => !used.has(i) && eligible.includes(x.p.position));
    if (pick >= 0) {
      used.add(pick);
      total += available[pick].score;
    }
  }
  return total;
}

/** Circle-method round robin, repeated to fill the given number of weeks. */
export function roundRobin(teamCount: number, weeks: number): [number, number][][] {
  const ids = Array.from({ length: teamCount + (teamCount % 2) }, (_, i) => i);
  const n = ids.length;
  const rounds: [number, number][][] = [];
  for (let r = 0; r < n - 1; r++) {
    const games: [number, number][] = [];
    for (let i = 0; i < n / 2; i++) {
      const a = ids[i];
      const b = ids[n - 1 - i];
      if (a < teamCount && b < teamCount) games.push([a, b]);
    }
    rounds.push(games);
    ids.splice(1, 0, ids.pop()!);
  }
  return Array.from({ length: weeks }, (_, w) => rounds[w % rounds.length]);
}

export type ScenarioComparison = {
  playoffPctA: number;
  playoffPctB: number;
  /** B minus A, in percentage points. */
  playoffDelta: number;
  /** Standard error of the paired difference, in percentage points. */
  playoffDeltaSe: number;
  titleDelta: number;
  titleDeltaSe: number;
};

/** Paired comparison of one team across two scenarios run with the same seed. */
export function compareScenarios(a: SeasonResult, b: SeasonResult, teamIndex: number): ScenarioComparison {
  const paired = (x: Uint8Array[], y: Uint8Array[]) => {
    const n = Math.min(x.length, y.length);
    let sum = 0, sumSq = 0;
    for (let i = 0; i < n; i++) {
      const d = y[i][teamIndex] - x[i][teamIndex];
      sum += d; sumSq += d * d;
    }
    const mean = sum / n;
    const variance = n > 1 ? (sumSq - n * mean * mean) / (n - 1) : 0;
    return { mean: mean * 100, se: Math.sqrt(Math.max(0, variance) / n) * 100 };
  };
  const playoff = paired(a.madePlayoffs, b.madePlayoffs);
  const title = paired(a.wonTitle, b.wonTitle);
  return {
    playoffPctA: a.teams[teamIndex].playoffPct,
    playoffPctB: b.teams[teamIndex].playoffPct,
    playoffDelta: playoff.mean,
    playoffDeltaSe: playoff.se,
    titleDelta: title.mean,
    titleDeltaSe: title.se,
  };
}
