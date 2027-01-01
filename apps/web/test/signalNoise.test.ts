import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { factorsFor, signalOrNoise } from "@/lib/signalNoise";
import type { SleeperWeekEntry } from "@/lib/playerCard";
import { SignalNoiseView } from "@/components/signal-noise";
import stored from "@/data/signal-noise.json";

const HALF = { rec: 0.5, rec_yd: 0.1, rec_td: 6, rush_yd: 0.1, rush_td: 6, pass_yd: 0.04, pass_td: 4 };
const TABLE = [{ afterWeek: 3, usage: 0.5, efficiency: 0.5, touchdowns: 0.2, base: 0 }];
const wk = (s: Record<string, number>): SleeperWeekEntry => ({ stats: { gp: 1, ...s } });
const weeks = (xs: (Record<string, number> | null)[]) => Object.fromEntries(xs.map((s, i) => [String(i + 1), s ? wk(s) : null]));

// WR expected 8 targets, 5 catches, 60 yards, half a TD a game (11.5 pts).
const wrProj = weeks([{ rec_tgt: 8, rec: 5, rec_yd: 60, rec_td: 0.5, pts_half_ppr: 11.5 }]);
const tdGame = (td: number) => ({ rec_tgt: 6, rec: 4, rec_yd: 50, rec_td: td, off_snp: 50, tm_off_snp: 60 });

describe("signal or noise", () => {
  it("splits a touchdown-driven hot start into workload, efficiency and touchdowns", () => {
    const s = signalOrNoise({
      position: "WR",
      week: 6,
      stats: weeks([tdGame(1), tdGame(2), tdGame(1), tdGame(2), tdGame(1)]),
      projections: wrProj,
      scoring: HALF,
      table: TABLE,
    })!;
    expect(s.expected).toBe(11.5);
    expect(s.actual).toBe(15.4); // 7 + 1.4 TD x 6
    const part = (k: string) => s.parts.find((p) => p.key === k)!.points;
    expect(part("usage")).toBe(-2.1); // 2 fewer targets x 8.5 / 8
    expect(part("touchdowns")).toBe(5.4);
    expect(part("efficiency")).toBe(0.6);
    expect(s.verdict).toBe("touchdowns");
    expect(s.headline).toMatch(/noise/i);
    // 11.5 - 2.125 x .5 + .625 x .5 + 5.4 x .2
    expect(s.believe).toBe(11.8);
    expect(s.tds).toEqual({ expected: 0.5, actual: 1.4 });
    expect(s.snaps.season).toBeCloseTo(0.83, 2);
  });

  it("calls a workload jump signal and keeps most of it", () => {
    const rbProj = weeks([{ rush_att: 10, rush_yd: 40, rec_tgt: 2, rec: 1.5, rec_yd: 10, rush_td: 0.3, pts_half_ppr: 7.55 }]);
    const g = { rush_att: 20, rush_yd: 80, rec_tgt: 4, rec: 3, rec_yd: 20 };
    const s = signalOrNoise({ position: "RB", week: 5, stats: weeks([g, g, g, g]), projections: rbProj, scoring: HALF, table: TABLE })!;
    expect(s.verdict).toBe("usage");
    expect(s.headline).toMatch(/signal/i);
    expect(s.believe).toBeGreaterThan(s.expected);
    expect(s.believe).toBeLessThan(s.actual);
  });

  it("says nothing when it's too early or the player wasn't expected to matter", () => {
    const four = weeks([tdGame(1), tdGame(1), tdGame(1), tdGame(1)]);
    expect(signalOrNoise({ position: "WR", week: 3, stats: four, projections: wrProj, scoring: HALF })).toBeNull(); // 2 weeks done
    expect(signalOrNoise({ position: "WR", week: 5, stats: weeks([tdGame(1), null, null, tdGame(1)]), projections: wrProj, scoring: HALF })).toBeNull(); // 2 games
    expect(signalOrNoise({ position: "WR", week: 5, stats: four, projections: weeks([{ rec_tgt: 3, rec: 2, rec_yd: 20, pts_half_ppr: 3 }]), scoring: HALF })).toBeNull();
    expect(signalOrNoise({ position: "K", week: 8, stats: four, projections: wrProj, scoring: HALF })).toBeNull();
  });

  it("uses his first projected game when he wasn't projected in week 1", () => {
    const proj = { "1": { stats: { pts_half_ppr: 0 } }, "2": wk({ rec_tgt: 8, rec: 5, rec_yd: 60, rec_td: 0.5, pts_half_ppr: 11.5 }) };
    const s = signalOrNoise({ position: "WR", week: 6, stats: weeks([null, tdGame(1), tdGame(1), tdGame(1), tdGame(1)]), projections: proj, scoring: HALF, table: TABLE })!;
    expect(s.expectedWeek).toBe(2);
    expect(s.games).toBe(4);
  });

  it("picks his position's latest backtested stage, and the stored factors say touchdowns stick less than yards", () => {
    expect(factorsFor("WR", 2)).toBeNull();
    expect(factorsFor("WR", 4)?.afterWeek).toBe(3);
    expect(factorsFor("WR", 8)?.afterWeek).toBe(7);
    expect(factorsFor("RB", 16)?.afterWeek).toBe(11);
    expect(factorsFor("K", 8)).toBeNull();
    for (const [pos, fs] of Object.entries(stored.byPosition)) {
      expect(fs.length, pos).toBe(3);
      for (const f of fs) {
        expect(f.touchdowns, pos).toBeLessThan(Math.max(f.usage, f.efficiency));
        for (const k of ["usage", "efficiency", "touchdowns"] as const) expect(f[k]).toBeGreaterThanOrEqual(0), expect(f[k]).toBeLessThanOrEqual(1);
      }
    }
  });

  it("renders the card", () => {
    const s = signalOrNoise({ position: "WR", week: 6, stats: weeks([tdGame(1), tdGame(2), tdGame(1), tdGame(2), tdGame(1)]), projections: wrProj, scoring: HALF, table: TABLE })!;
    const html = renderToStaticMarkup(createElement(SignalNoiseView, { s, name: "Test Player" }));
    expect(html).toContain("Signal or noise?");
    expect(html).toContain("Noise");
    expect(html).toContain("Believe now");
    expect(html).toContain("1.40 a game vs 0.50 expected");
    expect(html).toContain("doesn&#x27;t change any projection");
  });
});
