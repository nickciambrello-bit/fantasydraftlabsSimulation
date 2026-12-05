import { describe, expect, it } from "vitest";
import { riskTags, seasonBoomBust, weekBoomBust, weekBoomThresholds, weekChanceAtLeast, weekRange } from "../src";

describe("season boom / bust odds", () => {
  it("first picks at a position boom more than late ones", () => {
    for (const pos of ["QB", "RB", "WR", "TE"]) {
      const early = seasonBoomBust(pos, 1)!;
      const late = seasonBoomBust(pos, 40)!;
      expect(early.boom).toBeGreaterThan(late.boom);
      expect(early.boom).toBeGreaterThan(0.3);
      expect(late.boom).toBeLessThan(0.15);
      for (const x of [early.boom, early.bust, late.boom, late.bust]) expect(x).toBeGreaterThanOrEqual(0), expect(x).toBeLessThanOrEqual(1);
    }
  });
  it("has no odds for kickers, defenses or a bad rank", () => {
    expect(seasonBoomBust("K", 1)).toBeNull();
    expect(seasonBoomBust("RB", 0)).toBeNull();
  });
  it("only moves the odds for tags that held up", () => {
    const base = seasonBoomBust("RB", 10)!;
    const tagged = seasonBoomBust("RB", 10, ["age", "injury_history", "new_team", "new_coach"])!;
    expect(tagged.baseBoom).toBe(base.baseBoom);
    if (tagged.movedBy.length === 0) expect(tagged.boom).toBe(base.boom);
    else expect(tagged.boom !== base.boom || tagged.bust !== base.bust).toBe(true);
  });
});

describe("risk tags", () => {
  it("tags age, missed time, new team and new coach", () => {
    const r = riskTags("RB", { age: 29.2, gamesShare: [0.5, 0.6, 1], newTeam: true, newCoach: true });
    expect(r.keys).toEqual(["age", "injury_history", "new_team", "new_coach"]);
    expect(r.tags.every((t) => t.tone === "bad" && t.why.length > 20)).toBe(true);
    expect(r.tags[0].label).toBe("Age 29");
  });
  it("needs 2 of 3 seasons with missed time, and ignores seasons before he was in the league", () => {
    expect(riskTags("WR", { gamesShare: [0.5, 1, 1] }).keys).toEqual([]);
    expect(riskTags("WR", { gamesShare: [0.5, null, null] }).keys).toEqual([]);
    expect(riskTags("WR", { gamesShare: [0.7, 0.7, null] }).keys).toEqual(["injury_history"]);
  });
  it("uses position ages", () => {
    expect(riskTags("WR", { age: 29 }).keys).toEqual([]);
    expect(riskTags("QB", { age: 33 }).keys).toEqual([]);
    expect(riskTags("QB", { age: 36 }).keys).toEqual(["age"]);
  });
});

describe("weekly boom / bust odds", () => {
  it("matches the calibrated range: ~10% at or above the ceiling, ~90% at or above the floor", () => {
    const r = weekRange(15, "WR")!;
    expect(weekChanceAtLeast(15, "WR", r.ceiling)!).toBeCloseTo(0.1, 1);
    expect(weekChanceAtLeast(15, "WR", r.median)!).toBeCloseTo(0.5, 1);
    expect(weekChanceAtLeast(15, "WR", r.floor)!).toBeCloseTo(0.9, 1);
  });
  it("finds the score where about 12 players are expected to get there", () => {
    const pool = Array.from({ length: 80 }, (_, i) => ({ position: "WR", projection: 20 - i * 0.2 }));
    const t = weekBoomThresholds(pool).WR;
    const expected = pool.reduce((s, p) => s + weekChanceAtLeast(p.projection, "WR", t)!, 0);
    expect(expected).toBeCloseTo(12, 0);
    const star = weekBoomBust(20, "WR", t)!;
    const depth = weekBoomBust(6, "WR", t)!;
    expect(star.boom).toBeGreaterThan(depth.boom);
    expect(star.bust).toBeLessThan(depth.bust);
  });
});

describe("weekly line (over/under, boom, dud)", () => {
  it("turns chances into American odds", async () => {
    const { americanOdds } = await import("../src");
    expect(americanOdds(0.5)).toBe("-100");
    expect(americanOdds(0.25)).toBe("+300");
    expect(americanOdds(0.6)).toBe("-150");
    expect(americanOdds(0.09)).toBe("+1000");
  });

  it("puts the line at the median so over and under are close to even", async () => {
    const { weekBettingLine, weekChanceAtLeast } = await import("../src");
    for (const [pos, proj] of [["QB", 18], ["RB", 12], ["WR", 9], ["TE", 7]] as const) {
      const l = weekBettingLine(proj, pos, proj * 1.8)!;
      expect(l.line % 1).toBe(0.5);
      const over = weekChanceAtLeast(proj, pos, l.line)!;
      expect(over).toBeGreaterThan(0.35);
      expect(over).toBeLessThan(0.65);
      expect(l.boomPct!).toBeLessThan(0.5);
      expect(l.boom!.startsWith("+")).toBe(true);
      expect(l.dudUnder).toBeLessThan(proj);
    }
    expect(weekBettingLine(0, "RB", 20)).toBeNull();
  });
});
