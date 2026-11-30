import { describe, expect, it } from "vitest";
import { evaluateTrade, simulateRestOfSeason, type LeagueTeam, type SimWeek } from "../src";

const SLOTS = ["QB", "RB", "WR", "FLEX", "BN"];

function league(): { teams: LeagueTeam[]; weeks: SimWeek[]; playoffs: SimWeek[] } {
  const proj = new Map<string, number>();
  const teams: LeagueTeam[] = ["A", "B", "C", "D"].map((id, i) => {
    const players = [
      { id: `${id}qb`, position: "QB" },
      { id: `${id}rb`, position: "RB" },
      { id: `${id}wr`, position: "WR" },
      { id: `${id}wr2`, position: "WR" },
    ];
    proj.set(`${id}qb`, 18);
    proj.set(`${id}rb`, 12 + i);
    proj.set(`${id}wr`, 12);
    proj.set(`${id}wr2`, 8);
    return { id, players, wins: 5, losses: 5, ties: 0, pointsFor: 1000 };
  });
  // A has a stud RB on the bench behind nobody: give A an extra great RB.
  teams[0].players.push({ id: "Astud", position: "RB" });
  proj.set("Astud", 25);
  const week = (w: number, m: [string, string][]): SimWeek => ({ week: w, projections: proj, matchups: m });
  return {
    teams,
    weeks: [week(12, [["A", "B"], ["C", "D"]]), week(13, [["A", "C"], ["B", "D"]])],
    playoffs: [week(14, []), week(15, [])],
  };
}

describe("trade calculator", () => {
  it("odds add up across the league", () => {
    const { teams, weeks, playoffs } = league();
    const out = simulateRestOfSeason(teams, { slots: SLOTS, playoffTeams: 2, regularWeeks: weeks, playoffWeeks: playoffs, sims: 1000 });
    expect(out.reduce((s, t) => s + t.playoffPct, 0)).toBeCloseTo(200, 5);
    expect(out.reduce((s, t) => s + t.champPct, 0)).toBeCloseTo(100, 5);
  });

  it("the team that gets the better player improves, the other gets worse", () => {
    const { teams, weeks, playoffs } = league();
    const result = evaluateTrade(
      teams,
      { teamA: "A", teamB: "B", aGives: ["Astud"], bGives: ["Bwr2"] },
      { slots: SLOTS, playoffTeams: 2, regularWeeks: weeks, playoffWeeks: playoffs, sims: 2000, seed: 3 }
    );
    expect(result.b.after.starterPoints).toBeGreaterThan(result.b.before.starterPoints);
    expect(result.b.after.champPct).toBeGreaterThan(result.b.before.champPct);
    expect(result.a.after.starterPoints).toBeLessThan(result.a.before.starterPoints);
    expect(result.a.after.champPct).toBeLessThan(result.a.before.champPct);
  });
});

describe("draft pick values", () => {
  it("fall by round and shift for keepers", async () => {
    const { pickValue } = await import("../src");
    expect(pickValue(1)).toBeGreaterThan(pickValue(2));
    expect(pickValue(1, 1)).toBeCloseTo(pickValue(2), 8);
    expect(pickValue(16)).toBeGreaterThan(0);
  });
});
