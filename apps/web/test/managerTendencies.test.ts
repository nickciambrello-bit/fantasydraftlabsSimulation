import { describe, expect, it } from "vitest";
import { summarizeTendencies, type HistoryPick, type HistoryTrade } from "@/lib/managerTendencies";

function draft(season: number, owner: string, positions: string[], rookies = 0): HistoryPick[] {
  return positions.map((position, i) => ({ season, owner, round: i + 1, pickNo: i * 2 + (owner === "a" ? 1 : 2), player: `${owner}${season}-${i}`, position, rookie: i < rookies, keeper: false }));
}

describe("manager tendencies", () => {
  const picks: HistoryPick[] = [
    ...draft(2025, "a", ["RB", "RB", "RB", "WR", "WR", "WR", "TE", "QB", "WR", "WR"]),
    ...draft(2026, "a", ["RB", "RB", "WR", "RB", "WR", "WR", "WR", "QB", "TE", "WR"]),
    ...draft(2025, "b", ["WR", "WR", "QB", "WR", "RB", "TE", "RB", "RB", "WR", "WR"], 5),
    ...draft(2026, "b", ["WR", "QB", "WR", "TE", "RB", "WR", "RB", "RB", "WR", "WR"], 5),
    { season: 2026, owner: "a", round: 4, pickNo: 7, player: "Kept Guy", position: "WR", rookie: false, keeper: true },
  ];
  const trades: HistoryTrade[] = [
    { season: 2026, week: 5, owners: ["a", "b"], playersIn: { b: 1 }, picksIn: { a: 2 }, picksOut: { b: 2 } },
    { season: 2026, week: 8, owners: ["a", "b"], playersIn: { b: 1 }, picksIn: { a: 1 }, picksOut: { b: 1 } },
  ];
  const out = summarizeTendencies(picks, trades, [
    { owner: "a", team: "Team A" },
    { owner: "b", team: "Team B" },
  ]);
  const a = out.find((t) => t.owner === "a")!;
  const b = out.find((t) => t.owner === "b")!;

  it("measures early-round habits against the league", () => {
    const rb = a.positionMix.early.find((x) => x.position === "RB")!;
    expect(rb.share).toBeCloseTo(5 / 6, 2);
    expect(rb.league).toBeCloseTo(5 / 12, 2);
    expect(a.standouts.some((s) => s.startsWith("RB in rounds 1-3"))).toBe(true);
    expect(b.standouts.some((s) => s.startsWith("WR in rounds 1-3"))).toBe(true);
  });

  it("keeps keepers out of the habits but lists them", () => {
    expect(a.keepers).toEqual([{ season: 2026, player: "Kept Guy", position: "WR", round: 4 }]);
    expect(a.seasonsDrafted).toEqual([2025, 2026]);
  });

  it("first-QB round, rookies and pick trading", () => {
    expect(a.avgFirstRound.QB).toBe(8);
    expect(b.avgFirstRound.QB).toBe(2.5);
    expect(a.standouts.some((s) => s.startsWith("First QB"))).toBe(true);
    expect(b.rookieShare).toBe(0.5);
    expect(a.trades).toMatchObject({ count: 2, picksReceived: 3, picksSent: 0 });
    expect(a.standouts).toContain("Buys draft picks: got 3, sent 0");
    expect(b.standouts.some((s) => s.startsWith("Sells draft picks"))).toBe(true);
  });
});
