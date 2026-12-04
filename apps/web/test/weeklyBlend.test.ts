import { describe, expect, it } from "vitest";
import { WEEKLY_BLEND_WEIGHTS } from "@fantasy-labs/engine";
import { attachOurWeek, projectedPoints, sleeperProjectedPoints, type WeekProjection } from "@/lib/sleeperSeason";

const half = { rec: 0.5, rec_yd: 0.1, rec_td: 6, rush_yd: 0.1, rush_td: 6, pass_yd: 0.04, pass_td: 4, pass_int: -2, fum_lost: -2 };
const rb = (): WeekProjection => ({
  playerId: "1", name: "Test RB", position: "RB", team: "AAA", opponent: "BBB", injuryStatus: null,
  stats: { rush_yd: 80, rush_td: 0.5, rec: 3, rec_yd: 20 },
});
const ours = { opp: "BBB", line: [16, 4, 0] as [number, number, number], half: 18, p10: null, p90: null, injury: null };
const file = { season: 2026, week: { week: 13 }, players: { "1": { week: ours } } };

describe("weekly blend in the app", () => {
  it("attaches our number only for the file's season and week", () => {
    expect(attachOurWeek(new Map([["1", rb()]]), 2026, 13, file).get("1")!.ours).toEqual(ours);
    expect(attachOurWeek(new Map([["1", rb()]]), 2026, 14, file).get("1")!.ours).toBeUndefined();
    expect(attachOurWeek(new Map([["1", rb()]]), "2025", 13, file).get("1")!.ours).toBeUndefined();
  });
  it("blends Sleeper's points with ours in league scoring", () => {
    const p = rb();
    const sleeper = sleeperProjectedPoints(p.stats, half, "RB");
    expect(sleeper).toBeCloseTo(14.5, 2);
    const w = WEEKLY_BLEND_WEIGHTS.RB;
    expect(projectedPoints(p.stats, half, "RB", ours)).toBeCloseTo((1 - w) * 14.5 + w * 18, 1);
    expect(projectedPoints(p.stats, half, "RB")).toBeCloseTo(14.5, 2);
  });
});
