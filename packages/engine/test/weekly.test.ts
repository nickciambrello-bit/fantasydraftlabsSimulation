import { describe, expect, it } from "vitest";
import { blendWeekPoints, createRng, drawWeekScore, WEEKLY_BLEND_WEIGHTS, WEEKLY_ESPN_WEIGHTS, weekRange, weekRatioQuantiles } from "../src";

describe("weekly blend", () => {
  it("is mostly Sleeper, part ours, for skill positions", () => {
    for (const p of ["QB", "RB", "WR", "TE"]) {
      expect(WEEKLY_BLEND_WEIGHTS[p]).toBeGreaterThan(0);
      expect(WEEKLY_BLEND_WEIGHTS[p]).toBeLessThanOrEqual(0.5);
    }
    const w = WEEKLY_BLEND_WEIGHTS.WR;
    expect(blendWeekPoints(10, 20, "WR")).toBeCloseTo(10 * (1 - w) + 20 * w, 2);
  });
  it("falls back to Sleeper when we have no number, for K/DEF, and when Sleeper says he won't play", () => {
    expect(blendWeekPoints(12, null, "RB")).toBe(12);
    expect(blendWeekPoints(8, 20, "K")).toBe(8);
    expect(blendWeekPoints(0.2, 9, "WR")).toBe(0.2);
  });
  it("adds ESPN as a third source when we have its number (still mostly Sleeper + ESPN, part ours)", () => {
    for (const p of ["QB", "RB", "WR", "TE"]) {
      const [wo, we] = WEEKLY_ESPN_WEIGHTS[p];
      expect(wo).toBeGreaterThan(0);
      expect(we).toBeGreaterThan(0);
      expect(wo + we).toBeLessThan(1);
    }
    const [wo, we] = WEEKLY_ESPN_WEIGHTS.RB;
    expect(blendWeekPoints(10, 20, "RB", 14)).toBeCloseTo(wo * 20 + we * 14 + (1 - wo - we) * 10, 2);
    // ESPN but no number of ours: Sleeper and ESPN only
    expect(blendWeekPoints(10, null, "RB", 14)).toBeCloseTo(10 + (we / (1 - wo)) * 4, 2);
    // no ESPN number: the two-source blend as before
    expect(blendWeekPoints(10, 20, "RB", null)).toBe(blendWeekPoints(10, 20, "RB"));
    // Sleeper says he won't play, K/DEF: Sleeper's number
    expect(blendWeekPoints(0.2, 9, "WR", 9)).toBe(0.2);
    expect(blendWeekPoints(8, 20, "K", 12)).toBe(8);
  });
});

describe("weekly ranges", () => {
  it("orders floor <= median <= projection-ish <= ceiling", () => {
    for (const [pos, proj] of [["QB", 20], ["RB", 14], ["WR", 8], ["TE", 5]] as const) {
      const r = weekRange(proj, pos)!;
      expect(r.floor).toBeGreaterThanOrEqual(0);
      expect(r.floor).toBeLessThan(r.median);
      expect(r.median).toBeLessThanOrEqual(proj * 1.1);
      expect(r.ceiling).toBeGreaterThan(proj);
    }
  });
  it("gives low projections a wider relative spread than high ones", () => {
    const low = weekRange(6.5, "WR")!;
    const high = weekRange(16, "WR")!;
    expect(low.ceiling / 6.5).toBeGreaterThan(high.ceiling / 16);
  });
  it("uses the nearest band outside the data and nothing for K/DEF", () => {
    expect(weekRatioQuantiles("TE", 30)).toEqual(weekRatioQuantiles("TE", 10));
    expect(weekRatioQuantiles("K", 8)).toBeNull();
    expect(weekRange(0, "WR")).toEqual({ floor: 0, median: 0, ceiling: 0 });
  });
  it("simulated weeks match the range", () => {
    const rng = createRng("t");
    const draws = Array.from({ length: 20000 }, () => drawWeekScore({ id: "x", position: "RB", projection: 14 }, rng)).sort((a, b) => a - b);
    const r = weekRange(14, "RB")!;
    expect(draws[2000]).toBeCloseTo(r.floor, 0);
    expect(draws[18000]).toBeCloseTo(r.ceiling, 0);
  });
});

describe("source disagreement", () => {
  it("flags only 2+ point gaps at skill positions", async () => {
    const { sourceDisagreement } = await import("../src");
    expect(sourceDisagreement(10, 11.9, "WR")).toBeNull();
    const d = sourceDisagreement(11.7, 7.0, "TE")!;
    expect(d.gap).toBeCloseTo(-4.7);
    expect(d.leaning).toBe("lower");
    expect(sourceDisagreement(8, 12, "K")).toBeNull();
    expect(sourceDisagreement(0.2, 9, "WR")).toBeNull();
    expect(sourceDisagreement(10, null, "WR")).toBeNull();
  });
});
