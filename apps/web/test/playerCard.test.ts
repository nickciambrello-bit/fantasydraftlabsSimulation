import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { autoWriteup, boxScore, gameRows, pickWriteup, writeupFacts, type SleeperWeekEntry } from "@/lib/playerCard";
import { depthChartFor, type RawPlayer } from "@/lib/players";
import { PlayerName } from "@/components/player-card";

const HALF = { rec: 0.5, rec_yd: 0.1, rec_td: 6, rush_yd: 0.1, rush_td: 6 };
const g = (opp: string, s: Record<string, number>): SleeperWeekEntry => ({ opponent: opp, stats: { gp: 1, tm_off_snp: 60, ...s } });

// Weeks 1-5: bye in week 3, missed week 4 (entry with no gp).
const raw: Record<string, SleeperWeekEntry> = {
  "1": g("LAR", { off_snp: 30, rush_att: 10, rush_yd: 50, rec: 2, rec_tgt: 3, rec_yd: 10, pos_rank_half_ppr: 30 }),
  "2": g("MIA", { off_snp: 36, rush_att: 12, rush_yd: 60, rec: 3, rec_tgt: 4, rec_yd: 20 }),
  "3": null,
  "4": { opponent: "DEN", stats: {} },
  "5": g("SEA", { off_snp: 48, rush_att: 18, rush_yd: 100, rush_td: 1, rec: 4, rec_tgt: 5, rec_yd: 30 }),
  "6": g("KC", { off_snp: 50, rush_att: 20, rush_yd: 90, rec: 5, rec_tgt: 6, rec_yd: 40, rush_td: 1 }),
  "7": g("LV", { off_snp: 54, rush_att: 22, rush_yd: 110, rush_td: 2, rec: 3, rec_tgt: 4, rec_yd: 25 }),
};

describe("player card: week by week", () => {
  const rows = gameRows(raw, HALF, "RB", 8);

  it("scores each game in the league's settings and marks byes / missed games", () => {
    expect(rows.map((r) => r.week)).toEqual([1, 2, 3, 4, 5, 6, 7]);
    expect(rows[0]).toMatchObject({ opp: "LAR", played: true, points: 7, snapPct: 0.5, posRank: 30 });
    expect(rows[2]).toMatchObject({ played: false, points: null, opp: null });
    expect(rows[3]).toMatchObject({ played: false, points: null, opp: "DEN" });
    expect(rows[4].points).toBe(21); // 10 + 6 + 2 + 3
  });

  it("stops before the week being projected", () => {
    expect(gameRows(raw, HALF, "RB", 3)).toHaveLength(2);
    expect(gameRows(null, HALF, "RB", 1)).toEqual([]);
  });

  it("writes a short box score by position", () => {
    expect(boxScore({ rush_att: 18, rush_yd: 100, rush_td: 1, rec: 4, rec_tgt: 5, rec_yd: 30 }, "RB")).toBe("18 car, 100 yd, 1 TD; 4/5 rec, 30 yd");
    expect(boxScore({ rec: 6, rec_tgt: 9, rec_yd: 82, rec_td: 1 }, "WR")).toBe("6/9 rec, 82 yd, 1 TD");
    expect(boxScore({ pass_cmp: 20, pass_att: 31, pass_yd: 240, pass_td: 2, pass_int: 1, rush_yd: 4 }, "QB")).toBe("20/31, 240 yd, 2 TD, 1 INT");
  });
});

describe("player card: write-up", () => {
  const depth = [
    { id: "1", name: "Lead Back", team: "SF", position: "RB", depthOrder: 1, injuryStatus: null },
    { id: "2", name: "Next Man", team: "SF", position: "RB", depthOrder: 2, injuryStatus: null },
  ];
  const base = {
    profile: { id: "1", name: "Lead Back", position: "RB", team: "SF" },
    week: 8,
    games: gameRows(raw, HALF, "RB", 8),
    raw,
    depth,
    injury: null,
    thisWeek: { opponent: "ARI", projection: 17.9, floor: 7, ceiling: 29, boomPct: 0.42, dudPct: 0.15, oppVsPos: 0.18, teamTotal: 24.5, modelGap: null },
  };

  it("collects the facts: averages, trend, snaps, usage, depth", () => {
    const f = writeupFacts(base);
    expect(f.gamesPlayed).toBe(5);
    expect(f.seasonAvg).toBeCloseTo((7 + 9.5 + 21 + 21.5 + 27) / 5, 1);
    expect(f.last3Avg).toBeCloseTo((21 + 21.5 + 27) / 3, 1);
    expect(f.snapLast3).toBeCloseTo(0.84, 2);
    expect(f.usageLast3).toBeCloseTo((23 + 26 + 26) / 3, 1);
    expect(f.depthOrder).toBe(1);
    expect(f.depthBehindHim).toBe("Next Man");
    expect(f.best).toEqual({ week: 7, points: 27, opp: "LV" });
  });

  it("reads like a short note and uses only those facts", () => {
    const text = autoWriteup(writeupFacts(base));
    expect(text).toContain("trending up");
    expect(text).toContain("snap share has gone from");
    expect(text).toContain("Week 8 vs ARI is a good matchup: they give up 18% more points than average to running backs.");
    expect(text).toContain("He has a 42% shot at a top-12 week.");
    expect(text).not.toContain("17.9"); // the projection sits right above the note
    expect(text.split(". ").length).toBeLessThanOrEqual(6);
  });

  it("adds Vegas game script, missed games and an injured starter ahead of him", () => {
    const f = writeupFacts({
      ...base,
      profile: { ...base.profile, id: "2", name: "Next Man" },
      depth: [{ ...depth[0], injuryStatus: "Out" }, depth[1]],
      thisWeek: { ...base.thisWeek, teamTotal: 17, oppTeamTotal: 27 },
      games: gameRows({ ...raw, "6": { opponent: "KC", stats: {} } }, HALF, "RB", 8),
    });
    expect(f.missedRecently).toEqual([4, 6]);
    expect(f.teammatesHurt).toEqual([{ name: "Lead Back", status: "Out", depthOrder: 1 }]);
    const text = autoWriteup(f);
    expect(text).toContain("with SF a big underdog (trailing teams run less).");
    expect(text).not.toContain("scoring game"); // a 44 total is neither high nor low
    expect(text).toContain("He missed weeks 4 and 6");
    expect(text).toContain("With Lead Back listed Out, more work could come his way.");
  });

  it("handles a backup, an injured player and a bye", () => {
    const backup = autoWriteup(writeupFacts({ ...base, profile: { ...base.profile, id: "2", name: "Next Man" } }));
    expect(backup).toContain("Next is behind Lead Back on the depth chart");
    const hurt = autoWriteup(
      writeupFacts({ ...base, thisWeek: { ...base.thisWeek, projection: 0 }, injury: { status: "Out", bodyPart: "Ankle", notes: null, practice: null } })
    );
    expect(hurt).toContain("Listed Out, so we have him at 0 this week.");
    expect(autoWriteup(writeupFacts({ ...base, thisWeek: null }))).toContain("No game for SF in week 8.");
    expect(autoWriteup(writeupFacts({ ...base, games: [], raw: {} }))).toMatch(/^Lead Back hasn't logged a game yet/);
  });

  it("uses Claude's note only for the week it was written for", () => {
    const f = writeupFacts(base);
    const stored = { season: 2026, week: 8, players: { "1": "Claude's note." } };
    expect(pickWriteup(stored, 2026, 8, "1", f)).toEqual({ text: "Claude's note.", by: "claude", week: 8 });
    expect(pickWriteup(stored, 2026, 9, "1", f).by).toBe("auto");
    expect(pickWriteup(stored, 2026, 8, "2", f).by).toBe("auto");
  });
});

describe("player card: depth chart", () => {
  const db: Record<string, RawPlayer> = {
    a: { full_name: "WR One", team: "SF", position: "WR", depth_chart_position: "LWR", depth_chart_order: 1 },
    b: { full_name: "WR Slot", team: "SF", position: "WR", depth_chart_position: "SWR", depth_chart_order: 3 },
    c: { full_name: "WR Two", team: "SF", position: "WR", depth_chart_position: "RWR", depth_chart_order: 2 },
    d: { full_name: "Practice Squad", team: "SF", position: "WR" },
    e: { full_name: "Other Team", team: "LA", position: "WR", depth_chart_position: "LWR", depth_chart_order: 1 },
  };
  it("groups left, right and slot receivers and orders them", () => {
    expect(depthChartFor(db, "SF", "WR").map((r) => r.name)).toEqual(["WR One", "WR Two", "WR Slot"]);
  });
});

describe("tappable player name", () => {
  it("is plain text outside a league", () => {
    expect(renderToStaticMarkup(createElement(PlayerName, { id: "4034", name: "Christian McCaffrey" }))).toBe("<span class=\"\">Christian McCaffrey</span>");
  });
});

describe("Claude's weekly notes", () => {
  it("rejects notes that break the rules", async () => {
    const { checkNote, isStoredWriteups } = await import("@/lib/playerCard");
    expect(checkNote("He's playing 84% of the snaps. Good matchup vs ARI.")).toEqual([]);
    expect(checkNote("He scored 24.5 points last week.")).toContain("quotes a point total");
    expect(checkNote("One. Two. Three. Four. Five.")).toContain("5 sentences");
    expect(checkNote("**Start him**")).toContain("markdown or a link");
    expect(isStoredWriteups({ season: 2026, week: 13, players: {} })).toBe(true);
    expect(isStoredWriteups({ week: 13 })).toBe(false);
  });
});
