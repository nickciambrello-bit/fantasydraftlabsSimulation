import { describe, expect, it } from "vitest";
import type { SleeperMatchup } from "@/lib/sleeperSeason";
import { describeHeadToHead, headToHead, powerRankings, roastLines, seasonLines, teamWeeks, weekPlayed, weeklyAwards, type TeamWeek } from "@/lib/banter/stats";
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

  it("hands out the awards to the right teams", () => {
    const a = Object.fromEntries(weeklyAwards(rows, names).map((x) => [x.key, x]));
    expect(a.top.team).toBe("Team 1");
    expect(a.low.team).toBe("Team 2");
    expect(a.blowout.team).toBe("Team 1");
    expect(a.close.team).toBe("Team 3");
    expect(a.bench.team).toBe("Team 4");
    expect(a.bench.line).toContain("would have won");
    expect(a.mvp.stat).toContain("Q1");
    expect(a.dud.rosterId).toBe(4);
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

  it("ranks by title odds when there are odds, with movement", () => {
    const title = new Map([
      [1, { now: 10, before: 30 }],
      [2, { now: 5, before: 1 }],
      [3, { now: 60, before: 40 }],
      [4, { now: 25, before: 29 }],
    ]);
    const p = powerRankings(lines, names.team, title);
    expect(p.map((x) => x.rosterId)).toEqual([3, 4, 1, 2]);
    expect(p.find((x) => x.rosterId === 1)!.rankMove).toBe(-1);
    expect(p.find((x) => x.rosterId === 1)!.titleMove).toBe(-20);
    expect(powerRankings(lines, names.team).map((x) => x.rosterId)[0]).toBe(3);
  });

  it("writes roast lines from what happened, hottest first", () => {
    const lines4 = roastLines(4, lines, names.team, { titlePct: 0.4 });
    expect(lines4.length).toBeGreaterThan(0);
    expect(lines4.some((l) => l.text.includes("title odds: 0.4%"))).toBe(true);
    for (let i = 1; i < lines4.length; i++) expect(lines4[i - 1].heat).toBeGreaterThanOrEqual(lines4[i].heat);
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
    expect(describeHeadToHead(h, "X", "Y")).toBe("X leads Y 2-1 all-time.");
    expect(describeHeadToHead(headToHead(games, "y", "z"), "Y", "Z")).toBe("First time Y and Z have met.");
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

  it("has its own league section", () => {
    expect(sectionForPath("/leagues/abc/trash-talk", "abc")).toBe("banter");
  });
});
