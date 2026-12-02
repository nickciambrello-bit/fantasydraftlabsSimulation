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

describe("draft slot odds", () => {
  it("loser-bracket order: everyone gets exactly one slot, and bad teams pick early", async () => {
    const { simulateRestOfSeason, expectedPickValue } = await import("../src");
    const proj = new Map<string, number>();
    const teams = Array.from({ length: 8 }, (_, i) => {
      proj.set(`q${i}`, 10 + i * 2);
      return { id: `T${i}`, players: [{ id: `q${i}`, position: "QB" }], wins: i, losses: 7 - i, ties: 0, pointsFor: 100 * i };
    });
    const wk = (w: number) => ({ week: w, projections: proj, matchups: [] as [string, string][] });
    const out = simulateRestOfSeason(teams, {
      slots: ["QB"], playoffTeams: 4, regularWeeks: [], playoffWeeks: [wk(15), wk(16)], sims: 500, draftOrder: "loser-bracket",
    });
    for (const t of out) expect(t.slotOdds.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 8);
    for (let s = 0; s < 8; s++) expect(out.reduce((a, t) => a + t.slotOdds[s], 0)).toBeCloseTo(1, 8);
    // The last pick and the first pick always go to a non-playoff team (the last-place game).
    expect(out.slice(0, 4).reduce((a, t) => a + t.slotOdds[7] + t.slotOdds[0], 0)).toBeCloseTo(2, 8);
    // The champion picks 7th of 8 (second to last).
    expect(out.slice(4).reduce((a, t) => a + t.slotOdds[6], 0)).toBeCloseTo(1, 8);
    // The best team's first-rounder is worth less than a middling non-playoff team's.
    expect(expectedPickValue(out[7].slotOdds, 1)).toBeLessThan(expectedPickValue(out[2].slotOdds, 1));
  });
});

describe("royal rumble lottery", () => {
  it("is a valid lottery and entering later helps", async () => {
    const { royalRumbleLottery } = await import("../src");
    const odds = royalRumbleLottery(12, 3, { rumbles: 4000, seed: 1 });
    for (const row of odds) expect(row.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 8);
    for (let s = 0; s < 12; s++) expect(odds.reduce((a, r) => a + r[s], 0)).toBeCloseTo(1, 8);
    // Best odds (enters last) wins the first pick more often than worst odds (enters first).
    expect(odds[0][0]).toBeGreaterThan(odds[11][0] * 2);
  });
});

describe("playoff seeding by points", () => {
  it("gives the last seed to the most points among the rest when asked", () => {
    const team = (id: string, wins: number, pointsFor: number) => ({ id, players: [{ id: `${id}-qb`, position: "QB" }], wins, losses: 10 - wins, ties: 0, pointsFor });
    const teams = [team("a", 9, 1000), team("b", 7, 900), team("c", 6, 800), team("d", 3, 1500)];
    const week = { week: 15, matchups: [] as [string, string][], projections: new Map(teams.map((t) => [`${t.id}-qb`, 20])) };
    const base = { slots: ["QB"], playoffTeams: 2, regularWeeks: [], playoffWeeks: [week], sims: 200, seed: 1 };
    const plain = simulateRestOfSeason(teams, base);
    const wild = simulateRestOfSeason(teams, { ...base, pointsSeeds: 1 });
    const pct = (list: typeof plain, id: string) => list.find((o) => o.id === id)!.playoffPct;
    expect(pct(plain, "b")).toBe(100);
    expect(pct(plain, "d")).toBe(0);
    expect(pct(wild, "d")).toBe(100);
    expect(pct(wild, "b")).toBe(0);
  });
});

describe("division winners in seeding", () => {
  it("gets a weak division winner into the field, like the Playoffs tab", () => {
    const team = (id: string, wins: number, pointsFor: number, division: number) => ({ id, players: [{ id: `${id}-qb`, position: "QB" }], wins, losses: 10 - wins, ties: 0, pointsFor, division });
    // Division 2's best team (d) has the worst record of the four.
    const teams = [team("a", 9, 1000, 1), team("b", 8, 900, 1), team("c", 7, 800, 1), team("d", 3, 700, 2)];
    const week = { week: 15, matchups: [] as [string, string][], projections: new Map(teams.map((t) => [`${t.id}-qb`, 20])) };
    const base = { slots: ["QB"], playoffTeams: 2, regularWeeks: [], playoffWeeks: [week], sims: 200, seed: 1 };
    const pct = (list: ReturnType<typeof simulateRestOfSeason>, id: string) => list.find((o) => o.id === id)!.playoffPct;
    const off = simulateRestOfSeason(teams, base);
    const top3 = simulateRestOfSeason(teams, { ...base, divisionWinners: "top3" });
    const top7 = simulateRestOfSeason(teams, { ...base, divisionWinners: "top7" });
    expect(pct(off, "d")).toBe(0);
    expect(pct(top3, "d")).toBe(100);
    expect(pct(top7, "d")).toBe(100);
    expect(pct(top3, "b")).toBe(0);
  });
});
