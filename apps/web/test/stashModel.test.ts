import { describe, expect, it } from "vitest";
import { backupRbs, rankStash, starterState, stashValue, type StashOdds } from "../scripts/stash-model";

const SLOTS = ["QB", "RB", "RB", "WR", "FLEX", "BN", "BN"];
const odds: StashOdds = { open: { healthy: [0, 0.1, 0.2], listed: [0, 0.2, 0.2], missed: [0, 0.5, 0.3] }, pointsRatio: 0.6 };
const roster = [
  { id: "qb", position: "QB" },
  { id: "rb1", position: "RB" },
  { id: "rb2", position: "RB" },
  { id: "wr1", position: "WR" },
  { id: "wr2", position: "WR" },
];
const proj = new Map([
  ["qb", 20], ["rb1", 12], ["rb2", 8], ["wr1", 14], ["wr2", 6],
  ["star", 20], ["backup", 2], ["other", 1],
]);
const weeks = [0, 1, 2].map((j) => ({ week: 5 + j, projections: proj }));

describe("stash model (research only)", () => {
  it("maps Sleeper injury status to starter state", () => {
    expect(starterState(null)).toBe("healthy");
    expect(starterState("Questionable")).toBe("listed");
    expect(starterState("Out")).toBe("missed");
    expect(starterState("IR")).toBe("missed");
  });

  it("counts upside only after this week, weighted by the chance the starter sits", () => {
    const v = stashValue(roster, { player: { id: "backup", position: "RB" }, starterId: "star", starterState: "healthy" }, weeks, SLOTS, odds);
    // If the star sits the backup projects 0.6 x 20 = 12, replacing wr2 (6) in FLEX: +6.
    expect(v.ifStarterSits).toBeCloseTo(12);
    expect(v.byWeek[0].chance).toBe(0);
    expect(v.byWeek[1].addedIfSits).toBeCloseTo(6);
    expect(v.expectedPoints).toBeCloseTo(0.1 * 6 + 0.2 * 6);
  });

  it("a handcuff to your own starter also covers the points you lose", () => {
    const mine = [...roster, { id: "star", position: "RB" }];
    const v = stashValue(mine, { player: { id: "backup", position: "RB" }, starterId: "star", starterState: "missed" }, weeks, SLOTS, odds);
    // Star sits: without the backup, rb2 (8) and wr2... lineup loses star's 20; the backup's 12 fills in for rb2's slot value.
    expect(v.byWeek[1].addedIfSits).toBeGreaterThan(0);
    expect(v.expectedPoints).toBeGreaterThan(0);
  });

  it("ranks by expected points and finds free-agent backups from the depth chart", () => {
    const depth = [
      { id: "star", team: "AAA", position: "RB", depthOrder: 1, injuryStatus: "Questionable" },
      { id: "backup", team: "AAA", position: "RB", depthOrder: 2 },
      { id: "s2", team: "BBB", position: "RB", depthOrder: 1 },
      { id: "other", team: "BBB", position: "RB", depthOrder: 2 },
    ];
    const found = backupRbs(depth, new Set(["backup", "other"]));
    expect(found).toEqual([
      { backupId: "backup", starterId: "star", starterStatus: "Questionable" },
      { backupId: "other", starterId: "s2", starterStatus: null },
    ]);
    const ranked = rankStash(
      roster,
      [
        { player: { id: "other", position: "RB" }, starterId: "s2", starterState: "healthy" },
        { player: { id: "backup", position: "RB" }, starterId: "star", starterState: "listed" },
      ],
      weeks,
      SLOTS,
      { rosterFull: false, odds }
    );
    expect(ranked[0].player.id).toBe("backup");
  });
});
