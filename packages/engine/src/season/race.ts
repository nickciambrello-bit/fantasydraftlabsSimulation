// Playoff race: the rest-of-season simulation plus, for every game this week,
// each team's playoff odds if one side wins versus the other. That answers
// "what do I need?" and "who should I root for?".

import { simulateRestOfSeason, type LeagueTeam, type RestOfSeasonOptions, type TeamOutlook } from "./trade";

export type RaceGame = {
  week: number;
  a: string;
  b: string;
  /** Chance team a wins. */
  aWin: number;
  /** Playoff chance of every team (by id) when a wins / when b wins. */
  ifA: Record<string, number>;
  ifB: Record<string, number>;
};

export type PlayoffRace = { outlooks: TeamOutlook[]; games: RaceGame[] };

export function playoffRace(teams: LeagueTeam[], options: RestOfSeasonOptions): PlayoffRace {
  const n = teams.length;
  const index = new Map(teams.map((t, i) => [t.id, i]));
  const first = options.regularWeeks[0];
  const pairs = (first?.matchups ?? []).filter(([a, b]) => index.has(a) && index.has(b));
  const aWins = new Float64Array(pairs.length);
  const made = pairs.map(() => [new Float64Array(n), new Float64Array(n)]);
  const outlooks = simulateRestOfSeason(teams, options, new Map(), (seeds, winners) => {
    winners.forEach((w, g) => {
      const side = w === index.get(pairs[g][0]) ? 0 : 1;
      if (side === 0) aWins[g] += 1;
      for (const s of seeds) made[g][side][s] += 1;
    });
  });
  const sims = options.sims ?? 2000;
  const games = pairs.map(([a, b], g) => {
    const wa = aWins[g];
    const wb = sims - wa;
    const pctOf = (counts: Float64Array, total: number) =>
      Object.fromEntries(teams.map((t, i) => [t.id, total ? (counts[i] / total) * 100 : NaN]));
    return { week: first.week, a, b, aWin: wa / sims, ifA: pctOf(made[g][0], wa), ifB: pctOf(made[g][1], wb) };
  });
  return { outlooks, games };
}
