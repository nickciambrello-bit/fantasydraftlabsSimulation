import { describe, expect, it } from "vitest";
import { matchupPlayer, sideLineup, type MatchupPlayer } from "@/lib/matchup";

const SLOTS = ["QB", "RB", "WR", "FLEX", "BN", "BN", "IR"];
const p = (id: string, position: string, projection: number): MatchupPlayer => ({ id, name: id, position, projection, team: null, opponent: null, status: null, floor: null, median: null, ceiling: null });
const players = [p("qb", "QB", 18), p("rb", "RB", 12), p("rb2", "RB", 9), p("wr", "WR", 14), p("wr2", "WR", 4)];

describe("matchup lineups", () => {
  it("uses the lineup set in Sleeper, slot by slot, even when it isn't the best one", () => {
    const { lineup, fromSleeper } = sideLineup(players, SLOTS, ["qb", "rb", "wr", "wr2"]);
    expect(fromSleeper).toBe(true);
    expect(lineup.map((s) => `${s.slot}:${s.player?.id}`)).toEqual(["QB:qb", "RB:rb", "WR:wr", "FLEX:wr2"]);
  });

  it("shows an empty slot when Sleeper has nobody there", () => {
    const { lineup } = sideLineup(players, SLOTS, ["qb", "rb", "wr", "0"]);
    expect(lineup[3].player).toBeNull();
  });

  it("falls back to the best projected lineup when nothing is set", () => {
    const { lineup, fromSleeper } = sideLineup(players, SLOTS, null);
    expect(fromSleeper).toBe(false);
    expect(lineup.find((s) => s.slot === "FLEX")?.player?.id).toBe("rb2");
  });
});

describe("matchup players", () => {
  it("gives a player with no game zero and no range", () => {
    const x = matchupPlayer("123", undefined, {});
    expect(x.projection).toBe(0);
    expect(x.note).toBe("No game this week");
  });
  it("counts a player ruled out as zero with a note", () => {
    const x = matchupPlayer("9", { playerId: "9", name: "Hurt Guy", position: "WR", team: "KC", opponent: "LV", injuryStatus: "Out", stats: { rec: 6, rec_yd: 80 } }, { rec: 0.5, rec_yd: 0.1 });
    expect(x.projection).toBe(0);
    expect(x.note).toMatch(/Out/);
  });
  it("adds the floor-to-ceiling range around a healthy player's projection", () => {
    const x = matchupPlayer("8", { playerId: "8", name: "WR One", position: "WR", team: "KC", opponent: "LV", injuryStatus: null, stats: { rec: 6, rec_yd: 80 } }, { rec: 0.5, rec_yd: 0.1 });
    expect(x.projection).toBeGreaterThan(0);
    expect(x.floor!).toBeLessThan(x.projection);
    expect(x.ceiling!).toBeGreaterThan(x.projection);
  });
});
