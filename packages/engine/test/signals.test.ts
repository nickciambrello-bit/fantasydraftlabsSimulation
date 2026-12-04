import { describe, expect, it } from "vitest";
import { boardSignals, boardTiers, type RoomPlayer } from "../src";

const mk = (i: number, pos: string, team: string, weekly: number, value = 100 - i): RoomPlayer => ({
  id: `p${i}`, sleeper_player_id: `p${i}`, name: `P${i}`, position: pos, team, weekly, value, rank: i + 1,
});

describe("boardTiers", () => {
  it("splits a position where the drop to the next player is large", () => {
    const wk = [20, 19.8, 19.6, 15, 14.8, 14.6, 14.4, 10, 9.9];
    const tiers = boardTiers(wk.map((w, i) => mk(i, "RB", "AAA", w)));
    expect([...tiers.values()]).toEqual([1, 1, 1, 2, 2, 2, 2, 3, 3]);
  });
  it("numbers each position separately", () => {
    const tiers = boardTiers([mk(0, "QB", "A", 20), mk(1, "RB", "B", 18)]);
    expect(tiers.get("p0")).toBe(1);
    expect(tiers.get("p1")).toBe(1);
  });
});

describe("boardSignals", () => {
  it("flags the top third of early QBs by last-season TD rate", () => {
    const qbs = Array.from({ length: 12 }, (_, i) => mk(i, "QB", `T${i}`, 20 - i * 0.2));
    const last = Object.fromEntries(qbs.map((p, i) => [p.id, { season: 2025, pass_td_rate: 0.03 + i * 0.003 }]));
    const s = boardSignals(qbs, last);
    const flagged = qbs.filter((p) => s.get(p.id)?.some((x) => x.key === "qb-td-rate")).map((p) => p.id);
    expect(flagged).toEqual(["p8", "p9", "p10", "p11"]);
    expect(s.get("p11")![0].tone).toBe("bad");
    expect(s.get("p11")![0].why).toContain("6.3%");
  });
  it("adds the price-fix flags and never touches values or order", () => {
    const ps = Array.from({ length: 100 }, (_, i) => mk(i, "WR", `T${i % 32}`, 15 - i * 0.1));
    const before = JSON.stringify(ps);
    const s = boardSignals(ps, {}, { p3: { missed_last_season: true }, p90: { rookie: true }, p10: { rookie: true } });
    expect(s.get("p3")?.map((x) => x.key)).toEqual(["short-season"]);
    expect(s.get("p90")?.map((x) => x.key)).toEqual(["late-rookie"]);
    expect(s.get("p10")).toBeUndefined();
    expect(JSON.stringify(ps)).toBe(before);
  });
  it("ignores players without last-season stats", () => {
    const ps = Array.from({ length: 10 }, (_, i) => mk(i, "TE", `T${i}`, 10 - i * 0.2));
    expect(boardSignals(ps, {}).size).toBe(0);
  });
});

import { marketPriceFix } from "../src";
describe("marketPriceFix strength", () => {
  it("applies half of each fix at strength 0.5", () => {
    expect(marketPriceFix({ missed_last_season: true }, 10, 0.5)).toBeCloseTo(0.91);
    expect(marketPriceFix({ rookie: true }, 100, 0.5)).toBeCloseTo(0.975);
    expect(marketPriceFix({ rookie: true }, 50, 0.5)).toBe(1);
    expect(marketPriceFix({ missed_last_season: true }, 10)).toBeCloseTo(0.82);
  });
});
