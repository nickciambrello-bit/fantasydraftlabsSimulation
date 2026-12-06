import { describe, expect, it } from "vitest";
import { startSitAdvice, type WeeklyPlayer } from "@fantasy-labs/engine";
import { lockLabel, withGameState, type GameStatus } from "../lib/gameLocks";
import { startSitPredictions } from "../lib/ledger/predictions";

const games = new Map<string, GameStatus>([["KC", "complete"], ["LAR", "complete"], ["BUF", "in_progress"], ["PHI", "pre_game"]]);
const points = { players_points: { downs: 3.4, allen: 11.2 } };

describe("game locks", () => {
  it("marks players whose game is over or under way, with their points", () => {
    expect(withGameState({ id: "downs", position: "WR", projection: 12 }, "KC", games, points)).toMatchObject({ locked: true, actual: 3.4, final: true });
    expect(withGameState({ id: "allen", position: "QB", projection: 22 }, "BUF", games, points)).toMatchObject({ locked: true, actual: 11.2, final: false });
    expect(withGameState({ id: "hurts", position: "QB", projection: 20 }, "PHI", games, points).locked).toBeUndefined();
    expect(withGameState({ id: "x", position: "WR", projection: 5 }, null, games, points).locked).toBeUndefined();
  });

  it("labels them for the page", () => {
    expect(lockLabel({ locked: true, actual: 3.4, final: true })).toBe("Played: 3.4 pts (locked)");
    expect(lockLabel({ locked: true, actual: 11.2, final: false })).toBe("Playing now: 11.2 pts so far (locked)");
    expect(lockLabel({})).toBeNull();
  });

  it("Josh Downs case: a starter who already played is kept and never swapped out", () => {
    const slots = ["QB", "WR", "WR", "FLEX", "BN", "BN"];
    const roster: WeeklyPlayer[] = [
      { id: "qb", position: "QB", projection: 18 },
      { id: "wr1", position: "WR", projection: 15 },
      withGameState({ id: "downs", position: "WR", projection: 12 }, "KC", games, points),
      { id: "wr3", position: "WR", projection: 14 },
      { id: "rb", position: "RB", projection: 9 },
    ];
    const set = ["qb", "wr1", "downs", "rb"];
    const advice = startSitAdvice(roster, slots, [{ id: "o", position: "QB", projection: 50 }], { sims: 2000, seed: 1, current: set });
    expect(advice.lineup.map((s) => s.player?.id)).toEqual(["qb", "wr1", "downs", "wr3"]);
    expect(advice.changes.concat(advice.alternatives).some((c) => c.out.id === "downs")).toBe(false);

    const logged = startSitPredictions({ sleeperLeagueId: "L", season: 2026, week: 13 }, { rosterId: 1, set, started: true }, advice);
    expect(logged.some((p) => p.tool === "start_sit")).toBe(false);
    expect(logged.some((p) => p.subject === "downs")).toBe(false);
  });
});
