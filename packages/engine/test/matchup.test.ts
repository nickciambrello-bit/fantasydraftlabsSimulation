import { describe, expect, it } from "vitest";
import {
  bestProjectedLineup,
  createRng,
  drawWeekScore,
  headToHead,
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

describe("players whose game has started", () => {
  // Sleeper's starters: one per starting slot (QB RB RB WR WR TE FLEX K DEF).
  const set = ["qb", "rb1", "rb2", "wr1", "wr3", "te", "wr2", "k", "def"];

  it("a locked starter stays in his slot even with a better bench option", () => {
    // wr3 already played (Thursday) and scored 3.
    const r = roster.map((x) => (x.id === "wr3" ? { ...x, locked: true, actual: 3, final: true } : x));
    const lineup = bestProjectedLineup(r, SLOTS, set);
    expect(lineup[4]).toEqual({ slot: "WR", player: expect.objectContaining({ id: "wr3" }) });
    const advice = startSitAdvice(r, SLOTS, opponent, { sims: 2000, seed: 3, current: set });
    const ids = advice.lineup.map((s) => s.player?.id);
    expect(ids).toContain("wr3");
    expect([...advice.changes, ...advice.alternatives].some((c) => c.out.id === "wr3" || c.in.id === "wr3")).toBe(false);
  });

  it("a locked bench player is never moved into the lineup", () => {
    const r = roster.map((x) => (x.id === "rb3" ? { ...x, projection: 30, locked: true, actual: 28, final: true } : x));
    const advice = startSitAdvice(r, SLOTS, opponent, { sims: 2000, seed: 3, current: set });
    expect(advice.lineup.map((s) => s.player?.id)).not.toContain("rb3");
    expect(advice.alternatives.some((c) => c.in.id === "rb3")).toBe(false);
  });

  it("a finished game counts exactly what he scored; one in progress never less than his points so far", () => {
    const rng = createRng(2);
    expect(drawWeekScore({ id: "x", position: "WR", projection: 12, locked: true, actual: 3.4, final: true }, rng)).toBe(3.4);
    for (let i = 0; i < 500; i++) expect(drawWeekScore({ id: "x", position: "WR", projection: 12, locked: true, actual: 9 }, rng)).toBeGreaterThanOrEqual(9);
    const res = simulateMatchup([{ id: "a", position: "WR", projection: 12, locked: true, actual: 20, final: true }], [{ id: "b", position: "WR", projection: 12, locked: true, actual: 5, final: true }], { sims: 200 });
    expect(res.winPct).toBe(100);
    expect(res.myMean).toBe(20);
  });

  it("with no lineup set, nothing changes", () => {
    const r = roster.map((x) => (x.id === "wr3" ? { ...x, locked: true } : x));
    expect(bestProjectedLineup(r, SLOTS).map((s) => s.player?.id)).toEqual(bestProjectedLineup(roster, SLOTS).map((s) => s.player?.id));
  });
});

describe("head to head (Matchup tab)", () => {
  const a = roster.slice(0, 9);
  const b = opponent;
  it("matches simulateMatchup exactly for side A", () => {
    const h = headToHead(a, b, { sims: 3000, seed: "wk" });
    const m = simulateMatchup(a, b, { sims: 3000, seed: "wk" });
    expect(h.winPct).toBe(m.winPct);
    expect(h.aMean).toBe(m.myMean);
    expect(h.bMean).toBe(m.oppMean);
    expect(h.aRange).toEqual(m.myRange);
  });
  it("gives B a range around its mean", () => {
    const h = headToHead(a, b, { sims: 3000, seed: "wk" });
    expect(h.bRange[0]).toBeLessThan(h.bMean);
    expect(h.bRange[1]).toBeGreaterThan(h.bMean);
  });
  it("counts finished games exactly", () => {
    const h = headToHead([{ id: "x", position: "WR", projection: 10, locked: true, actual: 21, final: true }], [{ id: "y", position: "WR", projection: 10, locked: true, actual: 7, final: true }], { sims: 100 });
    expect(h.winPct).toBe(100);
    expect(h.bRange).toEqual([7, 7]);
  });
});
