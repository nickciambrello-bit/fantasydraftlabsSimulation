// Which players are locked this week: once a player's NFL game kicks off,
// Sleeper locks him where he is (a starter stays in his slot, a bench player
// can't be moved in). The Lineup advice, the home page tile and the Claude
// start_sit tool all use this so they never suggest a move Sleeper won't allow,
// and they count points already scored instead of a projection.

import type { WeeklyPlayer } from "@fantasy-labs/engine";
import type { SleeperMatchup } from "./sleeperSeason";

export type GameStatus = "pre_game" | "in_progress" | "complete";

/** Game status for every team playing in `week`, keyed by team abbreviation. Empty if Sleeper is unreachable. */
export async function fetchGameStatus(season: string | number, week: number): Promise<Map<string, GameStatus>> {
  const out = new Map<string, GameStatus>();
  try {
    const res = await fetch(`https://api.sleeper.app/schedule/nfl/regular/${season}`, { cache: "no-store" });
    if (!res.ok) return out;
    const games: { week: number; home: string; away: string; status: string }[] = await res.json();
    for (const g of games) {
      if (g.week !== week) continue;
      const status: GameStatus = g.status === "complete" ? "complete" : g.status === "in_progress" ? "in_progress" : "pre_game";
      out.set(g.home, status);
      out.set(g.away, status);
    }
  } catch {
    // No schedule: nobody is treated as locked (the old behaviour).
  }
  return out;
}

/** Adds locked / actual / final to a player whose game has started. */
export function withGameState<P extends WeeklyPlayer>(
  player: P,
  team: string | null | undefined,
  games: Map<string, GameStatus>,
  matchup?: Pick<SleeperMatchup, "players_points"> | null
): P & Pick<WeeklyPlayer, "locked" | "actual" | "final"> {
  const status = team ? games.get(team) : undefined;
  if (!status || status === "pre_game") return player;
  const actual = matchup?.players_points?.[player.id] ?? 0;
  return { ...player, locked: true, actual, final: status === "complete" };
}

/** Short label for a locked player: "Final: 3.4 pts" or "Playing: 9.0 pts so far". */
export function lockLabel(p: Pick<WeeklyPlayer, "locked" | "actual" | "final">): string | null {
  if (!p.locked) return null;
  const pts = (Math.round((p.actual ?? 0) * 10) / 10).toFixed(1);
  return p.final ? `Played: ${pts} pts (locked)` : `Playing now: ${pts} pts so far (locked)`;
}
