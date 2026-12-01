import { describe, expect, it } from "vitest";
import { faabBidAdvice, type FaabClaim, pickupValue, rankPickups, type WeekRoster } from "../src";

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

describe("FAAB bid advice", () => {
  const claim = (over: Partial<FaabClaim>): FaabClaim => ({
    season: 2026, week: 10, playerId: "x", position: "RB", posRank: 30, bid: 10, budget: 100, won: true, ...over,
  });

  it("bids rise with the chance of winning and match comparable winners", () => {
    const claims = [5, 10, 15, 20, 25, 30, 35, 40, 45, 50].map((bid, i) => claim({ bid, playerId: `p${i}` }));
    const advice = faabBidAdvice(claims, { season: 2026, week: 11, position: "RB", posRank: 30 }, { budget: 100, calibrated: false });
    const [b50, b75, b90] = advice.bids.map((b) => b.dollars);
    expect(b50).toBe(26);
    expect(b75).toBeGreaterThan(b50);
    expect(b90).toBeGreaterThan(b75);
    expect(advice.winChance(26)).toBeCloseTo(0.5, 5);
    // The fact-check correction bids higher, because prices rise over a season.
    const corrected = faabBidAdvice(claims, { season: 2026, week: 11, position: "RB", posRank: 30 }, { budget: 100 });
    expect(corrected.bids[0].dollars).toBe(36);
    expect(corrected.bids[1].dollars).toBeGreaterThanOrEqual(b75);
  });

  it("weights position, quality and recency", () => {
    const claims = [
      claim({ bid: 40, position: "RB", posRank: 12 }),
      claim({ bid: 2, position: "WR", posRank: 12 }),
      claim({ bid: 2, position: "RB", posRank: 70 }),
      claim({ bid: 2, position: "RB", posRank: 12, season: 2024 }),
    ];
    const advice = faabBidAdvice(claims, { season: 2026, week: 10, position: "RB", posRank: 12 }, { budget: 100 });
    expect(advice.comparables[0].bid).toBe(40);
    expect(advice.bids[0].dollars).toBe(41);
    // Losing bids don't set the price.
    const withLoser = faabBidAdvice([...claims, claim({ bid: 90, won: false })], { season: 2026, week: 10, position: "RB", posRank: 12 }, { budget: 100 });
    expect(withLoser.bids).toEqual(advice.bids);
  });

  it("never asks for more than beats every other team's remaining budget", () => {
    const claims = [claim({ bid: 60 }), claim({ bid: 70 })];
    const advice = faabBidAdvice(claims, { season: 2026, week: 10, position: "RB", posRank: 30 }, { budget: 100, richestOpponentLeft: 20 });
    expect(advice.guaranteed).toBe(21);
    expect(advice.bids.every((b) => b.dollars <= 21)).toBe(true);
    expect(advice.winChance(21)).toBe(1);
  });
});
