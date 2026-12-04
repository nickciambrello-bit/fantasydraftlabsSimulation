// Post-draft outlook: every team's playoff and title odds from the rosters it
// just drafted, instead of letter grades. Plays a full regular season (round
// robin) and the playoffs with the same weekly game draws as the in-season
// tools, each player at his projected points per game. No injuries, byes or
// waiver moves, so it's a rough first look; preseason projections only
// explain part of how a season goes.

import { roundRobin } from "../season/simulateSeason";
import { simulateRestOfSeason, type LeagueTeam, type RestOfSeasonOptions, type SimWeek } from "../season/trade";

export type DraftedPlayer = { id: string; position: string | null; weekly: number };

export type PostDraftOdds = {
  teamId: string;
  /** Projected starting-lineup points per week. */
  weekly: number;
  playoffPct: number;
  titlePct: number;
  meanWins: number;
};

export function postDraftOdds(
  rosters: Record<string, readonly DraftedPlayer[]>,
  slots: readonly string[],
  options: { playoffTeams?: number; regularWeeks?: number; sims?: number; seed?: number | string } & Pick<RestOfSeasonOptions, "pointsSeeds" | "medianGame"> = {}
): PostDraftOdds[] {
  const ids = Object.keys(rosters);
  const n = ids.length;
  if (n < 2) return [];
  const projections = new Map<string, number>();
  for (const list of Object.values(rosters)) for (const p of list) projections.set(p.id, Math.max(0, p.weekly));
  const regularWeeks = options.regularWeeks ?? 14;
  const schedule = roundRobin(n, regularWeeks);
  const weeks: SimWeek[] = schedule.map((games, w) => ({ week: w + 1, projections, matchups: games.map(([a, b]) => [ids[a], ids[b]] as [string, string]) }));
  const playoffTeams = Math.min(n, options.playoffTeams ?? 6);
  const rounds = Math.ceil(Math.log2(Math.max(2, playoffTeams)));
  const playoffWeeks: SimWeek[] = Array.from({ length: rounds }, (_, r) => ({ week: regularWeeks + r + 1, projections, matchups: [] }));
  const teams: LeagueTeam[] = ids.map((id) => ({
    id,
    players: rosters[id].map((p) => ({ id: p.id, position: p.position ?? "?" })),
    wins: 0,
    losses: 0,
    ties: 0,
    pointsFor: 0,
  }));
  const out = simulateRestOfSeason(teams, {
    slots,
    playoffTeams,
    regularWeeks: weeks,
    playoffWeeks,
    sims: options.sims ?? 2000,
    seed: options.seed ?? "post-draft",
    pointsSeeds: options.pointsSeeds,
    medianGame: options.medianGame,
  });
  return out
    .map((o) => ({
      teamId: o.id,
      weekly: o.starterPoints / (regularWeeks + rounds),
      playoffPct: o.playoffPct,
      titlePct: o.champPct,
      meanWins: o.meanWins,
    }))
    .sort((a, b) => b.titlePct - a.titlePct);
}
