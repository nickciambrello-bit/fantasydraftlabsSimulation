import { describe, expect, it } from "vitest";
import { buildFaabModel, pickupValue, rankPickups, type WeekRoster } from "../src";

const SLOTS = ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "BN", "BN"];
const roster = [
  { id: "qb", position: "QB" }, { id: "rb1", position: "RB" }, { id: "rb2", position: "RB" },
  { id: "wr1", position: "WR" }, { id: "wr2", position: "WR" }, { id: "te", position: "TE" },
  { id: "wr3", position: "WR" }, { id: "rb3", position: "RB" }, { id: "te2", position: "TE" },
];
const base: Record<string, number> = { qb: 20, rb1: 15, rb2: 10, wr1: 15, wr2: 12, te: 8, wr3: 9, rb3: 5, te2: 3 };
const weeks: WeekRoster[] = [13, 14, 15].map((week) => ({
  week,
  projections: new Map(Object.entries({ ...base, ...(week === 14 ? { rb1: 0 } : {}), farb: 12, fawr: 7, fate: 11 })),
}));

describe("pickup value", () => {
  it("counts only points that make the lineup better", () => {
    const rb = pickupValue(roster, { id: "farb", position: "RB" }, weeks, SLOTS);
    // Week 13/15: replaces the flex WR3 (9) -> +3 each. Week 14: fills RB1's zero (12 vs flex chain).
    expect(rb.byWeek[0].added).toBeCloseTo(3, 5);
    expect(rb.byWeek[1].added).toBeGreaterThan(rb.byWeek[0].added);
    expect(rb.weeksStarting).toBe(3);
    const wr = pickupValue(roster, { id: "fawr", position: "WR" }, weeks, SLOTS);
    expect(wr.pointsAdded).toBe(0);
  });

  it("pairs pickups with the cheapest drop when the roster is full", () => {
    const ranked = rankPickups(
      roster,
      [{ id: "farb", position: "RB" }, { id: "fawr", position: "WR" }, { id: "fate", position: "TE" }],
      weeks,
      SLOTS,
      { rosterFull: true }
    );
    expect(ranked[0].player.id).toBe("farb");
    expect(ranked.find((r) => r.player.id === "fawr")).toBeUndefined();
    expect(["te2", "rb3", "wr3"]).toContain(ranked[0].drop!.player.id);
  });
});

describe("FAAB model", () => {
  it("ranges come from the league's own winning bids by tier", () => {
    const claims = [];
    for (let week = 5; week <= 10; week++) {
      for (const [bid] of [[30], [12], [8], [2], [0]]) claims.push({ season: 2025, week, bid, budget: 100 });
    }
    const model = buildFaabModel(claims);
    const top = model.range(7, 1)!;
    expect(top.typical).toBeCloseTo(0.3, 5);
    const rest = model.range(7, 6)!;
    expect(rest.high).toBeLessThanOrEqual(0.02);
    expect(model.range(12, 1)!.basis).toContain("all weeks");
  });
});
