import { describe, expect, it } from "vitest";
import { ourSeasonPoints, ourSeasonRange, ourWeekPoints, SCORING_PRESETS, type OurPlayerProjection } from "../src";

const wr: OurPlayerProjection = {
  name: "Test WR",
  pos: "WR",
  team: "XYZ",
  gsis_id: "00-1",
  season: { games: 16, line: [150, 100, 0], half: 200, p10: 120, p50: 195, p90: 270, opp_per_game: { pass_att: 0, carries: 0.5, targets: 9 } },
  week: { opp: "ABC", line: [9, 6, 0], half: 12, p10: 4, p90: 21, injury: null },
};

describe("our projections", () => {
  it("re-scores the season line for any league", () => {
    expect(ourSeasonPoints(wr, SCORING_PRESETS.standard)).toBe(150);
    expect(ourSeasonPoints(wr, SCORING_PRESETS.ppr)).toBe(250);
  });
  it("scales the range to the league's scoring", () => {
    const r = ourSeasonRange(wr, SCORING_PRESETS.ppr)!;
    expect(r.low).toBeCloseTo(150);
    expect(r.high).toBeCloseTo(337.5);
  });
  it("gives week points only when there is a week", () => {
    expect(ourWeekPoints(wr, SCORING_PRESETS.half)).toBe(12);
    expect(ourWeekPoints({ ...wr, week: undefined }, SCORING_PRESETS.half)).toBeNull();
  });
});
