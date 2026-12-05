import { describe, expect, it } from "vitest";
import { espnLine, parseEspnPlayers } from "@/lib/ledger/espnSnapshot";
import { espnRows } from "@/lib/ledger/projectionSnapshot";
import { nameKey } from "@/lib/players";

// Shape of ESPN's public player feed (trimmed): statSourceId 1 = projection, 0 = actual;
// statSplitTypeId 0 = season, 1 = one week.
const feed = {
  players: [
    {
      player: {
        id: 111,
        fullName: "Test Receiver",
        defaultPositionId: 3,
        draftRanksByRankType: { PPR: { rank: 12 }, STANDARD: { rank: 15 } },
        ownership: { averageDraftPosition: 14.256 },
        stats: [
          { seasonId: 2027, scoringPeriodId: 0, statSourceId: 1, statSplitTypeId: 0, stats: { "42": 1200, "43": 8, "53": 90, "72": 1 } },
          { seasonId: 2027, scoringPeriodId: 3, statSourceId: 1, statSplitTypeId: 1, stats: { "42": 70, "43": 0.5, "53": 5.2 } },
          { seasonId: 2027, scoringPeriodId: 3, statSourceId: 0, statSplitTypeId: 1, stats: { "42": 150, "43": 2, "53": 9 } },
          { seasonId: 2026, scoringPeriodId: 0, statSourceId: 1, statSplitTypeId: 0, stats: { "42": 999 } },
        ],
      },
    },
    { player: { id: 222, fullName: "A Kicker", defaultPositionId: 5, stats: [] } },
    { player: { id: 333, fullName: "Unmapped Back", defaultPositionId: 2, stats: [] } },
  ],
};

describe("ESPN snapshot", () => {
  it("scores a stat line as [standard points, receptions, passing TDs]", () => {
    // 300 pass yds (12) + 2 TD (8) - 1 INT (-2) + 20 rush yds (2) = 20
    expect(espnLine({ "3": 300, "4": 2, "20": 1, "24": 20 })).toEqual([20, 0, 2]);
    // 1200 rec yds (120) + 8 TD (48) - 1 fumble lost (-2) = 166, 90 catches
    expect(espnLine({ "42": 1200, "43": 8, "53": 90, "72": 1 })).toEqual([166, 90, 0]);
  });

  it("keeps only this season's projections for skill players, with draft ranks", () => {
    const ps = parseEspnPlayers(feed, 2027);
    expect(ps.map((p) => p.espnId)).toEqual(["111", "333"]);
    const wr = ps[0];
    expect(wr.season).toEqual([166, 90, 0]);
    expect(wr.weeks.get(3)).toEqual([10, 5.2, 0]);
    expect(wr.rankPpr).toBe(12);
    expect(wr.rankStd).toBe(15);
    expect(wr.adp).toBe(14.26);
    expect(ps[1].season).toBeNull();
  });

  it("turns ESPN players into snapshot rows keyed by Sleeper id, skipping unmapped players", () => {
    const ps = parseEspnPlayers(feed, 2027);
    const ids = { byEspnId: new Map([["111", "9999"]]) };
    const pre = espnRows(ps, ids, "2027-08-20", 2027, "preseason", 0);
    expect(pre.map((r) => r.source)).toEqual(["espn_proj", "espn_rank"]);
    expect(pre[0]).toMatchObject({ sleeper_id: "9999", kind: "preseason", week: 0, value: { line: [166, 90, 0] } });
    expect(pre[1].value).toMatchObject({ rank_ppr: 12, rank_std: 15, adp: 14.26 });
    const wk = espnRows(ps, ids, "2027-09-25", 2027, "week", 3);
    expect(wk).toHaveLength(1);
    expect(wk[0]).toMatchObject({ source: "espn_proj", week: 3, value: { line: [10, 5.2, 0] } });
    expect(espnRows(ps, ids, "2027-09-25", 2027, "week", 4)).toHaveLength(0);
  });

  it("falls back to name + position when Sleeper has no ESPN id for a player", () => {
    const ps = parseEspnPlayers(feed, 2027);
    const ids = { byEspnId: new Map<string, string>(), byName: new Map([[nameKey("Test Receiver Jr.", "WR"), "777"]]) };
    expect(espnRows(ps, ids, "2027-08-20", 2027, "preseason", 0)[0].sleeper_id).toBe("777");
  });
});
