import { describe, expect, it } from "vitest";
import type { SleeperMatchup } from "@/lib/sleeperSeason";
import { headToHead, seasonLines, teamWeeks, weekPlayed, type TeamWeek } from "@/lib/banter/stats";
import { cardOfTheWeek, nameIrony, pickStorylines, rivalries, roastTeam, type StoryInput, type Storyline } from "@/lib/banter/storylines";
import { cardPath, readCard } from "@/lib/banter/cards";
import { sectionForPath } from "@/lib/leagueNav";

const SLOTS = ["QB", "RB", "WR", "FLEX", "BN", "BN"];
const POS: Record<string, string> = { q1: "QB", r1: "RB", w1: "WR", w2: "WR", r2: "RB", q2: "QB", r3: "RB", w3: "WR", w4: "WR", r4: "RB" };
const pos = (id: string) => POS[id] ?? "?";

function m(roster_id: number, matchup_id: number, starters: string[], pts: Record<string, number>): SleeperMatchup {
  return {
    roster_id,
    matchup_id,
    starters,
    players: Object.keys(pts),
    players_points: pts,
    points: starters.reduce((s, id) => s + (pts[id] ?? 0), 0),
  };
}

// Week: 1 beats 2 by a mile; 3 edges 4, and 4 left a big bench score that would have won.
const week1 = [
  m(1, 1, ["q1", "r1", "w1", "w2"], { q1: 30, r1: 25, w1: 20, w2: 15 }),
  m(2, 1, ["q1", "r1", "w1", "w2"], { q1: 10, r1: 5, w1: 6, w2: 4 }),
  m(3, 2, ["q1", "r1", "w1", "w2"], { q1: 20, r1: 15, w1: 12, w2: 10 }),
  m(4, 2, ["q1", "r1", "w1", "w2"], { q1: 18, r1: 2, w1: 12, w2: 10, r2: 30 }),
];
const names = { team: (r: number) => `Team ${r}`, player: (id: string) => ({ name: id.toUpperCase(), position: pos(id) }) };

describe("weekly awards", () => {
  const rows = teamWeeks(1, week1, SLOTS, pos);

  it("reads results and the best possible lineup", () => {
    const t4 = rows.find((r) => r.rosterId === 4)!;
    expect(t4.points).toBe(42);
    expect(t4.optimal).toBe(70); // r2 (30) for r1 (2)
    expect(t4.opponentPoints).toBe(57);
    expect(weekPlayed(week1)).toBe(true);
  });

});

describe("season lines", () => {
  const w2: TeamWeek[] = teamWeeks(2, [m(1, 1, ["q1"], { q1: 50 }), m(3, 1, ["q1"], { q1: 60 }), m(2, 2, ["q1"], { q1: 70 }), m(4, 2, ["q1"], { q1: 40 })], SLOTS, pos);
  const lines = seasonLines([teamWeeks(1, week1, SLOTS, pos), w2]);

  it("counts records, streaks and points", () => {
    const t1 = lines.get(1)!;
    expect([t1.wins, t1.losses, t1.streak]).toEqual([1, 1, -1]);
    expect(lines.get(3)!.streak).toBe(2);
    expect(lines.get(4)!.streak).toBe(-2);
    expect(lines.get(4)!.benchLeft).toBe(28);
  });

  it("measures schedule luck against an all-play record", () => {
    // Team 3 went 2-0 with the 2nd and 2nd best scores: 4 of 6 all-play wins -> 1.33 expected wins.
    expect(lines.get(3)!.luck).toBeCloseTo(0.7, 1);
  });

});

describe("head-to-head", () => {
  const games = [
    { season: 2024, week: 3, a: "x", b: "y", aPoints: 100, bPoints: 90 },
    { season: 2025, week: 5, a: "y", b: "x", aPoints: 140, bPoints: 80 },
    { season: 2026, week: 2, a: "x", b: "y", aPoints: 120, bPoints: 110 },
    { season: 2026, week: 4, a: "x", b: "z", aPoints: 120, bPoints: 110 },
  ];
  it("follows managers across seasons", () => {
    const h = headToHead(games, "x", "y");
    expect([h.aWins, h.bWins, h.games]).toEqual([2, 1, 3]);
    expect(h.biggest?.season).toBe(2025);
  });
});

describe("Monte's storylines (plain facts only)", () => {
  const line = (rosterId: number, wins: number, losses: number, pf: number, pa: number, streak: number, bench = 0) => ({
    rosterId, wins, losses, ties: 0, pointsFor: pf, pointsAgainst: pa, streak, allPlayWins: 0, allPlayGames: 0, luck: 0, benchLeft: bench,
    best: { week: 3, points: 150 }, worst: { week: 5, points: 60 + rosterId }, last3: 0,
  });
  const names: Record<number, string> = { 1: "Fraudsters", 2: "Nicks Losing Streak", 3: "4 Game Win Streak", 4: "Cursed Co", 5: "Middle", 6: "Bottom Feeders" };
  const lines = new Map([
    [1, line(1, 9, 3, 1300, 1100, 7)],
    [2, line(2, 6, 6, 1450, 1400, 3, 120)],
    [3, line(3, 7, 5, 1400, 1350, 2)],
    [4, line(4, 3, 9, 1550, 1600, -4)],
    [5, line(5, 6, 6, 1420, 1380, 1)],
    [6, line(6, 5, 7, 1250, 1450, -1, 300)],
  ]);
  const input: StoryInput = {
    lines,
    team: (r) => names[r],
    week: null,
    weekNumber: 12,
    upcoming: [[1, 2]],
    upcomingWeek: 13,
    ownerOf: (r) => `o${r}`,
    games: [{ season: 2025, week: 4, a: "o1", b: "o2", aPoints: 90, bPoints: 130 }],
    trades: [{ season: 2026, week: 2, sides: [{ team: "Middle", players: [{ name: "Star RB", points: 180 }], picks: [] }, { team: "Bottom Feeders", players: [{ name: "Bust WR", points: 20 }], picks: [] }] }],
    traders: new Set([5, 6, 3]),
    tradeCutoff: { season: 2026, week: 9 },
    playoffTeams: 6,
    playoffStart: 15,
  };
  const stories = pickStorylines(input);
  const kinds = stories.map((s) => s.kind);

  it("finds the fraud, the cursed team, bench disasters, name irony and trade autopsies", () => {
    expect(stories.find((s) => s.kind === "fraud")?.teams).toEqual(["Fraudsters"]);
    expect(stories.find((s) => s.kind === "cursed")?.teams).toEqual(["Cursed Co"]);
    expect(stories.find((s) => s.kind === "bench")?.teams).toEqual(["Bottom Feeders"]);
    expect(stories.find((s) => s.kind === "trade")?.facts.join(" ")).toContain("Middle got 180 points");
    expect(kinds).toContain("name");
    expect(kinds).toContain("freefall");
    expect(kinds).toContain("toilet");
  });

  it("never quotes a percentage or odds", () => {
    const text = JSON.stringify([stories, roastTeam(4, stories, input), rivalries(input)]);
    expect(text).not.toMatch(/%|odds|chance|projected|grade/i);
  });

  it("reads team names against reality", () => {
    expect(nameIrony("Nicks Losing Streak", line(2, 6, 6, 1, 1, 3), 5, 6)).toContain("won 3 straight");
    expect(nameIrony("4 Game Win Streak", line(3, 7, 5, 1, 1, 2), 3, 6)).toContain("2-game win streak");
    expect(nameIrony("4 Game Win Streak", line(3, 7, 5, 1, 1, 5), 3, 6)).toBeNull();
    expect(nameIrony("Playoff Bound", line(3, 2, 10, 1, 1, -3), 12, 6)).toContain("Bold name");
  });

  it("gives this week's matchups their history", () => {
    const [r] = rivalries(input);
    expect(r.lines[0]).toBe("Nicks Losing Streak owns Fraudsters: 1-0 all-time.");
  });
});

describe("share cards", () => {
  it("signs card links and refuses edited ones", async () => {
    const path = await cardPath({ k: "roast", L: "JandO", n: "Team 4", lines: ["Left 28 on the bench."] });
    const u = new URL(path, "https://x.test");
    expect(await readCard(u.searchParams.get("d"), u.searchParams.get("s"))).toEqual({ k: "roast", L: "JandO", n: "Team 4", lines: ["Left 28 on the bench."] });
    const forged = (await cardPath({ k: "roast", L: "JandO", n: "Team 1", lines: ["fake"] })).match(/d=([^&]+)/)![1];
    expect(await readCard(forged, u.searchParams.get("s"))).toBeNull();
  });

  it("no longer has a league section (retired Dec 2026; old links fall back to Draft)", () => {
    expect(sectionForPath("/leagues/abc/trash-talk", "abc")).toBe("draft");
  });
});

describe("card of the week", () => {
  const s = (kind: Storyline["kind"], team: string, heat: number, fresh = false): Storyline => ({ kind, label: kind, headline: `${team} ${kind}`, facts: [], teams: [team], heat, fresh });
  it("favors what happened this week and never repeats last week's pick", () => {
    const stories = [s("fraud", "A", 11), s("blowout", "B", 9, true), s("name", "C", 8)];
    expect(cardOfTheWeek(stories)?.teams[0]).toBe("B");
    expect(cardOfTheWeek(stories, s("blowout", "B", 1))?.teams[0]).toBe("A");
    expect(cardOfTheWeek([])).toBeNull();
  });
});
