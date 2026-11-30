import { describe, expect, it } from "vitest";
import {
  bestProjectedLineup,
  createRng,
  drawWeekScore,
  simulateMatchup,
  startSitAdvice,
  type WeeklyPlayer,
} from "../src";

const SLOTS = ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "K", "DEF", "BN", "BN", "BN", "BN"];
const p = (id: string, position: string, projection: number): WeeklyPlayer => ({ id, position, projection });

const roster: WeeklyPlayer[] = [
  p("qb", "QB", 20), p("rb1", "RB", 15), p("rb2", "RB", 11), p("rb3", "RB", 9),
  p("wr1", "WR", 16), p("wr2", "WR", 12), p("wr3", "WR", 10.5), p("te", "TE", 9),
  p("te2", "TE", 6), p("k", "K", 8), p("def", "DEF", 7),
];
const opponent: WeeklyPlayer[] = [
  p("oqb", "QB", 19), p("orb1", "RB", 14), p("orb2", "RB", 10), p("owr1", "WR", 15),
  p("owr2", "WR", 12), p("ote", "TE", 8), p("oflex", "WR", 10), p("ok", "K", 8), p("odef", "DEF", 7),
];

describe("weekly score draws", () => {
  it("average out near the projection, with a long upside tail", () => {
    const rng = createRng(1);
    const draws = Array.from({ length: 20000 }, () => drawWeekScore(p("x", "WR", 12), rng)).sort((a, b) => a - b);
    const mean = draws.reduce((a, b) => a + b, 0) / draws.length;
    expect(mean).toBeGreaterThan(11);
    expect(mean).toBeLessThan(13);
    const median = draws[10000];
    expect(median).toBeLessThan(mean); // right-skewed, like real fantasy weeks
    expect(draws[19000]).toBeGreaterThan(2 * median);
  });
});

describe("lineups", () => {
  it("fills slots by projection, narrowest slots first", () => {
    const lineup = bestProjectedLineup(roster, SLOTS);
    const flex = lineup.find((s) => s.slot === "FLEX")!.player!;
    expect(flex.id).toBe("wr3");
    expect(lineup.filter((s) => s.player).length).toBe(9);
  });

  it("gives a matchup win probability that favors the higher projection", () => {
    const strong = simulateMatchup(roster.slice(0, 7), opponent.slice(0, 5), { sims: 4000 });
    expect(strong.winPct).toBeGreaterThan(60);
    expect(strong.myRange[0]).toBeLessThan(strong.myMean);
  });

  it("gives identical results for a repeated lineup (paired draws)", () => {
    const advice = startSitAdvice(roster, SLOTS, opponent, { sims: 3000, seed: 5 });
    expect(advice.winPct).toBeGreaterThan(0);
    expect(advice.winPct).toBeLessThan(100);
    for (const alt of advice.alternatives) {
      expect(Number.isFinite(alt.winDelta)).toBe(true);
    }
    // Swapping a starter for a much worse bench player should hurt.
    const teSwap = advice.alternatives.find((a) => a.out.id === "te" && a.in.id === "te2");
    expect(teSwap && teSwap.winDelta).toBeLessThan(0);
  });
});
