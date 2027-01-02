import { afterEach, describe, expect, it } from "vitest";
import { choleskyCorrelation, headToHead, linkBetween, normalCdf, normalInv, setLinkedPlayers, simulateMatchup, type WeeklyPlayer } from "../src";

const p = (id: string, position: string, projection: number, team?: string, opponent?: string): WeeklyPlayer => ({ id, position, projection, team, opponent });

afterEach(() => setLinkedPlayers(false));

describe("link table", () => {
  it("links a QB with his own WR and against the defense he faces", () => {
    const qb = p("qb", "QB", 20, "KC", "BUF");
    expect(linkBetween(qb, p("wr", "WR", 14, "KC", "BUF"))).toBeGreaterThan(0.25);
    expect(linkBetween(qb, p("def", "DEF", 7, "BUF", "KC"))).toBeLessThan(-0.25);
    expect(linkBetween(qb, p("wr2", "WR", 14, "DAL", "NYG"))).toBe(0);
    expect(linkBetween(qb, p("x", "WR", 14))).toBe(0);
  });

  it("normal helpers round-trip and Cholesky reproduces the matrix", () => {
    for (const u of [0.01, 0.2, 0.5, 0.77, 0.999]) expect(normalCdf(normalInv(u))).toBeCloseTo(u, 6);
    const m = [[1, 0.33, -0.4], [0.33, 1, -0.13], [-0.4, -0.13, 1]];
    const L = choleskyCorrelation(m);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) expect(L[i].reduce((s, v, k) => s + v * L[j][k], 0)).toBeCloseTo(m[i][j], 9);
  });
});

describe("linked matchup sim", () => {
  const stack = [p("qb", "QB", 20, "KC", "BUF"), p("wr", "WR", 15, "KC", "BUF"), p("te", "TE", 10, "KC", "BUF")];
  const spread = [p("qb", "QB", 20, "KC", "BUF"), p("wr", "WR", 15, "DAL", "NYG"), p("te", "TE", 10, "SF", "SEA")];
  const opp = [p("oqb", "QB", 19, "MIA", "NYJ"), p("owr", "WR", 15, "DET", "GB"), p("ote", "TE", 9, "LV", "DEN")];

  it("is off by default: team fields change nothing", () => {
    const a = simulateMatchup(stack, opp, { sims: 3000, seed: 3 });
    const b = simulateMatchup(stack.map(({ team, opponent, ...x }) => x), opp.map(({ team, opponent, ...x }) => x), { sims: 3000, seed: 3 });
    expect(a.winPct).toBe(b.winPct);
    expect(a.myRange).toEqual(b.myRange);
  });

  it("widens a stacked lineup's range but keeps its average", () => {
    setLinkedPlayers(true);
    const stacked = simulateMatchup(stack, opp, { sims: 20000, seed: 4 });
    const apart = simulateMatchup(spread, opp, { sims: 20000, seed: 4 });
    expect(stacked.myRange[1] - stacked.myRange[0]).toBeGreaterThan(1.1 * (apart.myRange[1] - apart.myRange[0]));
    expect(Math.abs(stacked.myMean - apart.myMean)).toBeLessThan(0.5);
    setLinkedPlayers(false);
    const off = simulateMatchup(stack, opp, { sims: 20000, seed: 4 });
    expect(Math.abs(stacked.myMean - off.myMean)).toBeLessThan(0.5);
  });

  it("leaves players in games nobody else is in exactly as before", () => {
    const off = simulateMatchup(spread, opp, { sims: 3000, seed: 9 });
    setLinkedPlayers(true);
    const on = simulateMatchup(spread, opp, { sims: 3000, seed: 9 });
    expect(on.winPct).toBe(off.winPct);
    expect(on.myRange).toEqual(off.myRange);
  });

  it("starting the defense your QB faces narrows your range", () => {
    setLinkedPlayers(true);
    const facing = simulateMatchup([p("qb", "QB", 20, "KC", "BUF"), p("def", "DEF", 8, "BUF", "KC")], opp, { sims: 20000, seed: 5 });
    const other = simulateMatchup([p("qb", "QB", 20, "KC", "BUF"), p("def", "DEF", 8, "PIT", "CLE")], opp, { sims: 20000, seed: 5 });
    expect(facing.myRange[1] - facing.myRange[0]).toBeLessThan(other.myRange[1] - other.myRange[0]);
  });

  it("links across the two lineups, and headToHead matches simulateMatchup", () => {
    setLinkedPlayers(true);
    const theirs = [p("oqb", "QB", 19, "BUF", "KC"), p("owr", "WR", 15, "DET", "GB")];
    const h = headToHead(stack, theirs, { sims: 4000, seed: 2 });
    const m = simulateMatchup(stack, theirs, { sims: 4000, seed: 2 });
    expect(h.winPct).toBe(m.winPct);
    expect(h.bRange).toEqual(m.oppRange);
  });

  it("keeps a finished game's score fixed", () => {
    setLinkedPlayers(true);
    const done = { ...p("wr", "WR", 15, "KC", "BUF"), locked: true, actual: 22, final: true };
    const r = simulateMatchup([p("qb", "QB", 20, "KC", "BUF"), done], opp, { sims: 2000, seed: 1 });
    const qbOnly = simulateMatchup([p("qb", "QB", 20, "KC", "BUF")], opp, { sims: 2000, seed: 1 });
    expect(r.myMean - qbOnly.myMean).toBeCloseTo(22, 6);
  });
});
