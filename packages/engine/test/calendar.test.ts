import { describe, expect, it } from "vitest";
import { calendarWeek, currentFantasyWeek, weekLockTime, brierScore, calibrationTable, fitShrink, fitPositionScale, pointErrors, shrinkProbability } from "../src";

// 2026 season: week 1 opener Thursday Sept 10. Week 13 = Thu Dec 3 - Mon Dec 7.
const state = (display: number) => ({ week: display, display_week: display, season_type: "regular", season_start_date: "2026-09-10" });

describe("current fantasy week", () => {
  it("moves to the next week once Monday night is over, before Sleeper does on Wednesday", () => {
    // Monday Nov 30, 2026, during Monday night football (week 12): stay on 12.
    expect(currentFantasyWeek(state(12), new Date("2026-12-01T03:00:00Z"))).toBe(12);
    // Tuesday Dec 1 morning: Sleeper still says 12, the app should say 13.
    expect(currentFantasyWeek(state(12), new Date("2026-12-01T10:00:00Z"))).toBe(13);
    // Wednesday: Sleeper has caught up.
    expect(currentFantasyWeek(state(13), new Date("2026-12-02T15:00:00Z"))).toBe(13);
    // Thursday through Monday of week 13.
    expect(currentFantasyWeek(state(13), new Date("2026-12-06T18:00:00Z"))).toBe(13);
  });

  it("follows Sleeper when the date is missing or the season isn't regular", () => {
    expect(currentFantasyWeek({ week: 7, display_week: 7, season_type: "regular" }, new Date("2026-12-01T10:00:00Z"))).toBe(7);
    expect(currentFantasyWeek({ ...state(18), season_type: "post" }, new Date("2027-01-20T10:00:00Z"))).toBe(18);
  });

  it("never jumps more than one week past Sleeper or past week 18", () => {
    expect(currentFantasyWeek(state(5), new Date("2026-12-01T10:00:00Z"))).toBe(6);
    expect(currentFantasyWeek(state(18), new Date("2027-02-01T10:00:00Z"))).toBe(18);
  });

  it("counts week 1 from the opener", () => {
    expect(calendarWeek(state(1), new Date("2026-08-20T00:00:00Z"))).toBe(1);
    expect(calendarWeek(state(1), new Date("2026-09-15T08:00:00Z"))).toBe(1);
    expect(calendarWeek(state(1), new Date("2026-09-15T10:00:00Z"))).toBe(2);
    expect(weekLockTime(state(13), 13)?.toISOString()).toBe("2026-12-03T16:00:00.000Z");
  });
});

describe("accuracy scoring", () => {
  it("grades probabilities", () => {
    const calls = [
      { p: 0.8, happened: true },
      { p: 0.8, happened: true },
      { p: 0.8, happened: false },
      { p: 0.2, happened: false },
    ];
    expect(brierScore(calls)).toBeCloseTo((0.04 + 0.04 + 0.64 + 0.04) / 4);
    const table = calibrationTable(calls);
    expect(table.map((r) => r.n)).toEqual([1, 3]);
    expect(table[1].actual).toBeCloseTo(2 / 3);
    expect(shrinkProbability(0.9, 0.5)).toBeCloseTo(0.7);
  });

  it("shrinks overconfident probabilities toward 50%", () => {
    // Said 90% but it happened only 60% of the time.
    const calls = Array.from({ length: 100 }, (_, i) => ({ p: i % 2 ? 0.9 : 0.1, happened: i % 2 ? i % 10 < 6 : i % 10 >= 6 }));
    const fit = fitShrink(calls);
    expect(fit.k).toBeLessThan(0.5);
    expect(fit.after).toBeLessThan(fit.before);
  });

  it("measures projection bias and fits damped position multipliers", () => {
    const calls = Array.from({ length: 600 }, (_, i) => ({ position: i % 2 ? "RB" : "WR", projected: 10, actual: i % 2 ? 9 : 10 }));
    const rows = pointErrors(calls);
    expect(rows.find((r) => r.position === "RB")?.bias).toBeCloseTo(-1);
    const scale = fitPositionScale(calls);
    expect(scale.WR).toBeCloseTo(1);
    expect(scale.RB).toBeLessThan(1);
    expect(scale.RB).toBeGreaterThan(0.9);
  });
});
