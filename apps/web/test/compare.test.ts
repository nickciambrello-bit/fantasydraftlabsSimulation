import { describe, expect, it } from "vitest";
import {
  compareHref,
  defenseVsPosition,
  formatMetric,
  leadCounts,
  leaders,
  matchupLabel,
  METRICS,
  metricsFor,
  metricValue,
  parseIds,
  playerSeason,
  rosLastWeek,
  teamTotals,
  type ComparePlayer,
  type WeekLine,
} from "@/lib/compare";

const line = (team: string, opponent: string, position: string, stats: Record<string, number>): WeekLine => ({ team, opponent, position, stats: { gp: 1, ...stats } });

// Two weeks of a tiny league: ATL's WR1 and RB, plus a KC receiver.
const weeks = new Map<number, Map<string, WeekLine>>([
  [
    1,
    new Map([
      ["wr", line("ATL", "KC", "WR", { rec_tgt: 10, rec: 7, rec_yd: 90, rec_td: 1, rec_air_yd: 120, off_snp: 60, tm_off_snp: 65, pts_half_ppr: 19.5, pos_rank_half_ppr: 5 })],
      ["rb", line("ATL", "KC", "RB", { rush_att: 18, rush_yd: 80, rec_tgt: 5, rec: 4, rec_yd: 20, rec_air_yd: 0, off_snp: 40, tm_off_snp: 65, pts_half_ppr: 12, pos_rank_half_ppr: 20 })],
      ["kcwr", line("KC", "ATL", "WR", { rec_tgt: 5, rec: 3, rec_yd: 30, rec_air_yd: 40, pts_half_ppr: 4.5 })],
    ]),
  ],
  [
    2,
    new Map([
      // wr misses week 2
      ["rb", line("ATL", "NO", "RB", { rush_att: 20, rush_yd: 100, rush_td: 1, rec_tgt: 2, rec: 2, rec_yd: 10, off_snp: 50, tm_off_snp: 60, pts_half_ppr: 23, pos_rank_half_ppr: 3 })],
      ["other", line("ATL", "NO", "WR", { rec_tgt: 8, rec: 5, rec_yd: 60, rec_air_yd: 80, pts_half_ppr: 8.5 })],
      ["nowr", line("NO", "ATL", "WR", { rec_tgt: 6, rec: 4, rec_yd: 50, pts_half_ppr: 7 })],
    ]),
  ],
]);

const halfPpr = { rec: 0.5, rec_yd: 0.1, rec_td: 6, rush_yd: 0.1, rush_td: 6 };

function player(id: string, position: string, extra: Partial<ComparePlayer> = {}): ComparePlayer {
  const { games, windows } = playerSeason(id, position, weeks, teamTotals(weeks), halfPpr, 3);
  return { id, name: id, position, team: "ATL", age: 25, injury: null, owner: { label: "Free agent", rosterId: null, mine: false }, windows, games, thisWeek: null, ros: [], ...extra };
}

describe("team totals and shares", () => {
  it("adds up each team's targets and carries per game", () => {
    const t = teamTotals(weeks);
    expect(t.get("ATL|1")).toEqual({ targets: 15, carries: 18, airYards: 120 });
    expect(t.get("ATL|2")).toEqual({ targets: 10, carries: 20, airYards: 80 });
  });

  it("counts shares only over the games the player played", () => {
    const wr = player("wr", "WR");
    expect(wr.windows.season.games).toBe(1);
    // 10 of ATL's 15 week-1 targets; week 2 (missed) is left out
    expect(metricValue(METRICS.find((m) => m.key === "tgtShare")!, wr, "season", true)).toBeCloseTo(10 / 15);
    expect(metricValue(METRICS.find((m) => m.key === "snapPct")!, wr, "season", true)).toBeCloseTo(60 / 65);
    const rb = player("rb", "RB");
    expect(metricValue(METRICS.find((m) => m.key === "carryShare")!, rb, "season", true)).toBe(1);
  });

  it("scores games in the league's settings and keeps missed weeks as not played", () => {
    const wr = player("wr", "WR");
    expect(wr.games.map((g) => g.played)).toEqual([true, false]);
    expect(wr.games[0].points).toBeCloseTo(7 * 0.5 + 9 + 6);
    const rb = player("rb", "RB");
    expect(rb.windows.season.points).toBeCloseTo(8 + 2 + 2 + 10 + 6 + 1 + 1);
    expect(rb.windows.season.top12).toBe(1);
    expect(rb.windows.last3.games).toBe(2);
  });
});

describe("metrics", () => {
  it("per game vs totals", () => {
    const rb = player("rb", "RB");
    const carries = METRICS.find((m) => m.key === "carries")!;
    expect(metricValue(carries, rb, "season", true)).toBe(19);
    expect(metricValue(carries, rb, "season", false)).toBe(38);
    expect(formatMetric(carries, 19, true)).toBe("19.0");
    expect(formatMetric(carries, 38, false)).toBe("38");
  });

  it("leaves a stat blank for positions it doesn't apply to", () => {
    const rb = player("rb", "RB");
    expect(metricValue(METRICS.find((m) => m.key === "passYd")!, rb, "season", true)).toBeNull();
    expect(metricValue(METRICS.find((m) => m.key === "airShare")!, rb, "season", true)).toBeNull();
  });

  it("only shows rows for positions in the comparison and the chosen groups", () => {
    const keys = metricsFor([{ position: "RB" }, { position: "WR" }], ["usage"]).map((m) => m.key);
    expect(keys).toContain("tgtShare");
    expect(keys).toContain("carryShare");
    expect(keys).not.toContain("passAtt");
    expect(keys).not.toContain("points");
  });

  it("marks the leader, ties shared, nothing when all equal or only one value", () => {
    expect(leaders([3, 5, null])).toEqual([1]);
    expect(leaders([5, 5, 2])).toEqual([0, 1]);
    expect(leaders([4, 4])).toEqual([]);
    expect(leaders([4, null])).toEqual([]);
    expect(leaders([2, 1], true)).toEqual([1]);
  });

  it("counts rows led", () => {
    const a = player("wr", "WR");
    const b = player("other", "WR");
    const { counts, rows } = leadCounts([a, b], metricsFor([a, b], ["points"]), "season", true);
    expect(rows).toBeGreaterThan(0);
    expect(counts[0]).toBeGreaterThan(counts[1]);
  });

  it("rest-of-season projection and schedule ease", () => {
    const p = player("wr", "WR", {
      ros: [
        { week: 3, opponent: "KC", projection: 12, matchup: 0.2 },
        { week: 4, opponent: null, projection: 0, matchup: null },
        { week: 5, opponent: "NO", projection: 10.5, matchup: -0.1 },
      ],
    });
    expect(metricValue(METRICS.find((m) => m.key === "rosPts")!, p, "season", true)).toBe(22.5);
    expect(metricValue(METRICS.find((m) => m.key === "rosGames")!, p, "season", true)).toBe(2);
    expect(metricValue(METRICS.find((m) => m.key === "rosMatchup")!, p, "season", true)).toBeCloseTo(0.05);
    expect(matchupLabel(0.2)).toBe("easy");
    expect(matchupLabel(-0.1)).toBe("tough");
    expect(matchupLabel(0.02)).toBe("average");
  });
});

describe("defense vs position", () => {
  it("compares points a defense allows to the average defense", () => {
    const d = defenseVsPosition(weeks);
    // WR points allowed per game: KC 19.5 (ATL wr), ATL 4.5 (week 1) and 7 (week 2) = 5.75 a game, NO 8.5. Average 11.25.
    expect(d.get("KC")!.WR).toBeCloseTo(19.5 / 11.25 - 1, 2);
    expect(d.get("ATL")!.WR).toBeLessThan(0);
  });
});

describe("links and inputs", () => {
  it("builds and reads the ids list", () => {
    expect(compareHref("L", ["1", "2", "1"], 4)).toBe("/leagues/L/season/compare?team=4&ids=1%2C2");
    expect(compareHref("L", [])).toBe("/leagues/L/season/compare");
    expect(parseIds("1,2,,KC,1,<x>")).toEqual(["1", "2", "KC"]);
    expect(parseIds("1,2,3,4,5,6,7")).toHaveLength(6);
  });

  it("rest of season ends at the last playoff week, at most 6 weeks out", () => {
    expect(rosLastWeek({ playoff_week_start: 15, playoff_teams: 6 }, 13)).toBe(17);
    expect(rosLastWeek({ playoff_week_start: 15, playoff_teams: 4 }, 3)).toBe(8);
    expect(rosLastWeek({ playoff_week_start: 15, playoff_teams: 6 }, 18)).toBe(18);
  });
});
