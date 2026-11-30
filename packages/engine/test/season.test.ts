import { describe, expect, it } from "vitest";
import {
  backtestOutlooks,
} from "../src/projections/backtest";
import {
  buildOutlook,
  compareScenarios,
  createRng,
  drawSeason,
  roundRobin,
  SCORING_PRESETS,
  scoreLine,
  scoringFromSleeper,
  simulateSeason,
  type PlayerOutlook,
  type SkillPosition,
} from "../src";
import { analogLibrary } from "../src/projections/analogData";

const half = SCORING_PRESETS.half;
const SLOTS = ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "K", "DEF", "BN", "BN", "BN"];

function outlook(id: string, position: SkillPosition, positionRank: number): PlayerOutlook {
  return buildOutlook({ id, position, positionRank }, analogLibrary, half);
}

// A 12-team league where team t drafts the (t+1)-th player at each starting
// spot, so team 0 is clearly strongest and team 11 weakest.
function league(): { id: string; players: PlayerOutlook[] }[] {
  return Array.from({ length: 12 }, (_, t) => ({
    id: `team${t}`,
    players: [
      outlook(`qb${t}`, "QB", t + 1),
      outlook(`rb${t}a`, "RB", t + 1),
      outlook(`rb${t}b`, "RB", 24 - t),
      outlook(`rb${t}c`, "RB", 30 + t),
      outlook(`wr${t}a`, "WR", t + 1),
      outlook(`wr${t}b`, "WR", 24 - t),
      outlook(`wr${t}c`, "WR", 30 + t),
      outlook(`te${t}`, "TE", t + 1),
    ],
  }));
}

describe("scoring", () => {
  it("re-scores standard lines for PPR, TE premium and 6-pt passing TDs", () => {
    expect(scoreLine([10, 4, 0], "WR", half)).toBe(12);
    expect(scoreLine([10, 4, 0], "TE", { rec: 1, teRecBonus: 0.5, passTd: 4 })).toBe(16);
    expect(scoreLine([20, 0, 3], "QB", { rec: 0, teRecBonus: 0, passTd: 6 })).toBe(26);
    expect(scoringFromSleeper({ rec: 0.5, pass_td: 4 })).toEqual({ rec: 0.5, teRecBonus: 0, passTd: 4 });
  });
});

describe("player outlooks", () => {
  it("expects more from players drafted earlier at a position", () => {
    expect(outlook("a", "RB", 1).perWeek).toBeGreaterThan(outlook("b", "RB", 12).perWeek);
    expect(outlook("b", "RB", 12).perWeek).toBeGreaterThan(outlook("c", "RB", 40).perWeek);
  });

  it("includes missed games instead of assuming 17 healthy weeks", () => {
    const rb = outlook("rb", "RB", 10);
    expect(rb.availability).toBeGreaterThan(0.6);
    expect(rb.availability).toBeLessThan(0.95);
    expect(rb.season.p90).toBeGreaterThan(rb.season.p10 * 1.5);
  });

  it("leaves a season out when asked", () => {
    const o = buildOutlook({ id: "x", position: "WR", positionRank: 5 }, analogLibrary, half, { excludeSeason: 2023 });
    expect(o.analogLabels.some((l) => l.endsWith("2023"))).toBe(false);
  });

  it("rescales to an uploaded per-game projection", () => {
    const o = buildOutlook({ id: "x", position: "WR", positionRank: 20, projectedPerGame: 15 }, analogLibrary, half);
    expect(o.perGame).toBeCloseTo(15, 5);
  });

  it("draws the same season for the same seed", () => {
    const o = outlook("x", "TE", 3);
    expect(Array.from(drawSeason(o, createRng(7)))).toEqual(Array.from(drawSeason(o, createRng(7))));
  });
});

describe("season simulation", () => {
  it("schedules every team once a week", () => {
    for (const week of roundRobin(12, 14)) {
      const seen = week.flat();
      expect(new Set(seen).size).toBe(12);
    }
  });

  it("gives stronger rosters better odds and keeps totals consistent", () => {
    const result = simulateSeason(league(), { slots: SLOTS, playoffTeams: 6, sims: 400, seed: 3 });
    const playoff = result.teams.map((t) => t.playoffPct);
    expect(playoff.reduce((a, b) => a + b, 0)).toBeCloseTo(600, 5);
    expect(result.teams.reduce((a, t) => a + t.titlePct, 0)).toBeCloseTo(100, 5);
    expect(playoff[0]).toBeGreaterThan(playoff[11] + 30);
    expect(result.teams[0].meanWins).toBeGreaterThan(result.teams[11].meanWins);
  });

  it("is reproducible for a seed", () => {
    const a = simulateSeason(league(), { slots: SLOTS, sims: 100, seed: 9 });
    const b = simulateSeason(league(), { slots: SLOTS, sims: 100, seed: 9 });
    expect(a.teams).toEqual(b.teams);
  });

  it("isolates one roster change with common random numbers", () => {
    const base = league();
    const upgraded = base.map((t, i) =>
      i === 6 ? { ...t, players: t.players.map((p) => (p.id === "wr6a" ? outlook("wr-upgrade", "WR", 1) : p)) } : t
    );
    const opts = { slots: SLOTS, sims: 600, seed: 11 };
    const same = compareScenarios(simulateSeason(base, opts), simulateSeason(base, opts), 6);
    expect(same.playoffDelta).toBe(0);
    const better = compareScenarios(simulateSeason(base, opts), simulateSeason(upgraded, opts), 6);
    expect(better.playoffDelta).toBeGreaterThan(2 * better.playoffDeltaSe);
  });
});

describe("backtest", () => {
  it("analog ranges are calibrated and beat the old formulas", () => {
    const all = backtestOutlooks(analogLibrary, half).rows.find((r) => r.position === "ALL")!;
    expect(all.coverage80).toBeGreaterThan(74);
    expect(all.coverage80).toBeLessThan(86);
    expect(all.maeAnalogs).toBeLessThan(all.maeV171);
    expect(all.maeAnalogs).toBeLessThan(all.maeRepo);
  });
});
