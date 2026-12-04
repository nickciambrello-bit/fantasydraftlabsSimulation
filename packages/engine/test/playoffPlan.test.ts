import { describe, expect, it } from "vitest";
import {
  findHandcuffs,
  meetingsByWeek,
  rankBlocks,
  simulateRestOfSeason,
  stanceFor,
  startSitAdvice,
  swapStyle,
  type LeagueTeam,
  type SimWeek,
  type WeeklyPlayer,
} from "../src";

const SLOTS = ["QB", "RB", "WR", "FLEX", "BN"];

function league() {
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
    proj.set(`${id}wr2`, i === 1 ? 2 : 8); // B has a hole at FLEX
    return { id, players, wins: 5, losses: 5, ties: 0, pointsFor: 1000 };
  });
  proj.set("faRB", 11);
  const week = (w: number, m: [string, string][]): SimWeek => ({ week: w, projections: proj, matchups: m });
  return { teams, weeks: [week(13, [["A", "B"], ["C", "D"]])], playoffs: [week(14, []), week(15, [])] };
}

describe("playoff meetings", () => {
  it("adds meeting odds without changing any other number", () => {
    const { teams, weeks, playoffs } = league();
    const opts = { slots: SLOTS, playoffTeams: 4, regularWeeks: weeks, playoffWeeks: playoffs, sims: 800, seed: 5 };
    const plain = simulateRestOfSeason(teams, opts);
    const tracked = simulateRestOfSeason(teams, { ...opts, focusTeam: "A" });
    plain.forEach((p, i) => {
      expect(tracked[i].playoffPct).toBe(p.playoffPct);
      expect(tracked[i].champPct).toBe(p.champPct);
    });
    // Everyone makes a 4-team bracket, so A plays exactly one first-round opponent.
    const round1 = tracked.filter((t) => t.id !== "A").reduce((s, t) => s + (t.meetFocusPct?.[0] ?? 0), 0);
    expect(round1).toBeCloseTo(100, 5);
    expect(tracked.find((t) => t.id === "A")!.meetFocusPct!.every((x) => x === 0)).toBe(true);
    expect(meetingsByWeek([50, 25], [14, 15]).get(15)).toBeCloseTo(0.25);
  });

  it("ranks a free agent as a block when a likely opponent would start him", () => {
    const { teams, playoffs } = league();
    const opponents = teams
      .filter((t) => t.id !== "A")
      .map((t) => ({ id: t.id, players: t.players, meetByWeek: new Map([[14, t.id === "B" ? 0.6 : 0.2]]) }));
    const blocks = rankBlocks([{ id: "faRB", position: "RB" }], opponents, playoffs, SLOTS);
    expect(blocks).toHaveLength(1);
    expect(blocks[0].helps[0].teamId).toBe("B");
    // B: FLEX 2 -> 11 = +9 in week 14 at 60%. Week 15 has no meeting odds, so it doesn't count.
    expect(blocks[0].helps[0].pointsAdded).toBeCloseTo(9, 5);
    expect(blocks[0].helps[0].expected).toBeCloseTo(5.4, 5);
  });
});

describe("handcuffs", () => {
  it("finds the next RB on the depth chart that you don't own", () => {
    const depth = [
      { id: "s1", team: "DET", position: "RB", depthOrder: 1 },
      { id: "b1", team: "DET", position: "RB", depthOrder: 2 },
      { id: "b2", team: "DET", position: "RB", depthOrder: 3 },
      { id: "s2", team: "KC", position: "RB", depthOrder: 1 },
      { id: "b3", team: "KC", position: "RB", depthOrder: 2 },
    ];
    expect(findHandcuffs(["s1", "s2"], depth, new Set(["s1", "s2"]))).toEqual([
      { starterId: "s1", backupId: "b1", depthOrder: 2 },
      { starterId: "s2", backupId: "b3", depthOrder: 2 },
    ]);
    // Already own KC's backup: nothing to add for him.
    expect(findHandcuffs(["s2"], depth, new Set(["s2", "b3"]))).toEqual([]);
  });
});

describe("underdog / favored", () => {
  const p = (id: string, position: string, projection: number): WeeklyPlayer => ({ id, position, projection });
  it("labels the matchup and the kind of swap", () => {
    expect(stanceFor(30)).toBe("underdog");
    expect(stanceFor(50)).toBe("close");
    expect(stanceFor(75)).toBe("favored");
    expect(["upside", "safer", "better", "worse"]).toContain(swapStyle(p("a", "RB", 10), p("b", "WR", 10)));
    expect(swapStyle(p("a", "WR", 8), p("b", "WR", 14))).toBe("better");
  });

  it("start/sit reports the stance", () => {
    const roster = [p("q", "QB", 18), p("r", "RB", 12), p("w", "WR", 11), p("f", "WR", 9), p("b", "RB", 8)];
    const strong = [p("oq", "QB", 30), p("or", "RB", 25), p("ow", "WR", 25), p("of", "WR", 20)];
    const advice = startSitAdvice(roster, SLOTS, strong, { sims: 600, seed: 1 });
    expect(advice.stance).toBe("underdog");
  });
});
