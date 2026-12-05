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

describe("ESPN as a third weekly source", () => {
  it("reads ESPN's stat line in Sleeper's keys and adds league-free totals", async () => {
    const { espnStatsToSleeper, parseEspnWeeks, matchToSleeper } = await import("@/lib/espnWeekly");
    const st = espnStatsToSleeper({ "24": 60, "25": 0.5, "53": 4, "42": 30, "72": 0.1 });
    expect(st).toMatchObject({ rush_yd: 60, rush_td: 0.5, rec: 4, rec_yd: 30, fum_lost: 0.1 });
    expect(st.pts_half_ppr).toBeCloseTo(6 + 3 + 3 - 0.2 + 2, 2);
    const weeks = parseEspnWeeks(
      {
        players: [
          {
            player: {
              id: 5,
              fullName: "Espn Back",
              defaultPositionId: 2,
              stats: [
                { seasonId: 2026, scoringPeriodId: 14, statSourceId: 1, statSplitTypeId: 1, stats: { "24": 70 } },
                { seasonId: 2026, scoringPeriodId: 14, statSourceId: 0, statSplitTypeId: 1, stats: { "24": 150 } },
                { seasonId: 2025, scoringPeriodId: 14, statSourceId: 1, statSplitTypeId: 1, stats: { "24": 10 } },
              ],
            },
          },
          { player: { id: 6, fullName: "A Kicker", defaultPositionId: 5, stats: [{ seasonId: 2026, scoringPeriodId: 14, statSourceId: 1, statSplitTypeId: 1, stats: { "80": 2 } }] } },
        ],
      },
      2026
    );
    expect([...weeks.keys()]).toEqual([14]);
    expect(weeks.get(14)!.map((l) => l.stats.rush_yd)).toEqual([70]);
    const m = matchToSleeper(weeks.get(14)!, { byEspnId: new Map([["5", "1"]]) });
    expect(m.get("1")!.rush_yd).toBe(70);
  });
  it("blends Sleeper, ours and ESPN in league scoring", async () => {
    const { WEEKLY_ESPN_WEIGHTS } = await import("@fantasy-labs/engine");
    const { attachEspnWeek } = await import("@/lib/sleeperSeason");
    const p = attachEspnWeek(new Map([["1", rb()]]), new Map([["1", { rush_yd: 100, rec: 2, rec_yd: 10 }]])).get("1")!;
    const espn = 10 + 1 + 1; // 100 rush yds, 2 catches, 10 rec yds in half-PPR
    const [wo, we] = WEEKLY_ESPN_WEIGHTS.RB;
    expect(projectedPoints(p.stats, half, "RB", ours, p.espnStats)).toBeCloseTo(wo * 18 + we * espn + (1 - wo - we) * 14.5, 1);
    expect(projectedPoints(p.stats, half, "RB", null, p.espnStats)).toBeCloseTo(14.5 + (we / (1 - wo)) * (espn - 14.5), 1);
  });
});
