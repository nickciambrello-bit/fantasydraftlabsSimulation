import { describe, expect, it } from "vitest";
import { sideBySideStats } from "@/components/player-card";
import type { PlayerCardData } from "@/lib/playerCard";

const card = (name: string, proj: number, pts: number[], o: { floor: number; ceiling: number; boomPct: number; dudPct: number }): PlayerCardData => ({
  id: name, name, position: "WR", team: "KC", number: null, age: null, yearsExp: null, college: null, injury: null, week: 14,
  thisWeek: { opponent: "LV", projection: proj, outlook: { line: proj, overPct: 0.5, boomAt: 20, boomPct: o.boomPct, dudUnder: proj / 2, dudPct: o.dudPct, floor: o.floor, ceiling: o.ceiling }, split: null },
  games: pts.map((p, i) => ({ week: i + 1, opp: "X", played: true, points: p, snapPct: null, line: "", posRank: null })),
  seasonAvg: pts.reduce((s, x) => s + x, 0) / pts.length, depth: [], writeup: { text: "", by: "auto", week: 14 } as PlayerCardData["writeup"],
});

describe("side-by-side pop-up stats", () => {
  const a = card("A", 15, [10, 20, 30, 4], { floor: 5, ceiling: 26, boomPct: 0.2, dudPct: 0.15 });
  const b = card("B", 12, [12, 12, 12], { floor: 6, ceiling: 20, boomPct: 0.1, dudPct: 0.1 });
  const s = Object.fromEntries(sideBySideStats(a, b).map((x) => [x.label, x]));
  it("lines up this week's numbers and season form for both", () => {
    expect(s["Projected"].a).toBe(15);
    expect(s["Projected"].b).toBe(12);
    expect(s["Last 3 games"].a).toBeCloseTo(18);
    expect(s["Best game"].a).toBe(30);
    expect(s["Games played"].b).toBe(3);
  });
  it("knows lower dud odds are better", () => {
    expect(s["Dud odds"].better).toBe("low");
    expect(s["Projected"].better).toBe("high");
  });
});
