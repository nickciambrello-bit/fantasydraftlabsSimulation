import { describe, expect, it } from "vitest";
import { draftList, parsePos, parseView, toCsv, toTsv, weeklyList } from "@/lib/expertRankings";

const rp = (name: string, xpts: number, play = 1, injury: string | null = null) => ({
  gsis_id: name, sleeper_id: null, name, team: "AAA", opp: "BBB", pts: xpts / Math.max(play, 0.01), play, xpts, injury,
});
const file = {
  season: 2026,
  generated_at: "2026-12-05T11:00:00+00:00",
  week: {
    week: 14,
    rankings: {
      scoring: "half-PPR", made_at: "2026-12-05T11:00:00+00:00", about: "",
      QB: [rp("Q1", 22), rp("Q2", 18, 0.6, "Questionable")], RB: [rp("R1", 15), rp("R2", 0, 0, "Out")], WR: [], TE: [],
    },
  },
  players: {
    a: { name: "Low TE", pos: "TE", team: "X", season: { half: 90 }, flags: { rookie: true } },
    b: { name: "High TE", pos: "TE", team: "Y", season: { half: 150 } },
    c: { name: "Some QB", pos: "QB", team: "Z", season: { half: 300 } },
  },
} as never;

describe("public rankings (ours only)", () => {
  it("keeps the weekly order the model wrote and explains low chances to play", () => {
    const l = weeklyList(file, "QB")!;
    expect(l.week).toBe(14);
    expect(l.inactivesCheckedAt).toBeNull();
    expect(l.rows.map((r) => r.name)).toEqual(["Q1", "Q2"]);
    expect(l.rows[1].note).toBe("Questionable, 60% to play");
    expect(weeklyList(file, "RB")!.rows[1].note).toBe("Out");
  });

  it("returns null for weekly lists in the offseason", () => {
    expect(weeklyList({ season: 2026, week: null } as never, "QB")).toBeNull();
  });

  it("ranks draft lists by our season points within the position", () => {
    const l = draftList(file, "TE");
    expect(l.rows.map((r) => [r.rank, r.name])).toEqual([[1, "High TE"], [2, "Low TE"]]);
    expect(l.rows[1].note).toBe("Rookie");
  });

  it("writes a tab-delimited feed with one player per line", () => {
    const t = toTsv(weeklyList(file, "QB")!).trim().split("\n");
    expect(t[0]).toBe("Rank\tPlayer\tTeam\tPos\tNotes");
    expect(t[2]).toBe("2\tQ2\tAAA\tQB\tQuestionable, 60% to play");
    expect(toCsv(draftList(file, "TE")).split("\n")[1]).toBe("1,High TE,Y,TE,,150.0,");
  });

  it("falls back to safe defaults for bad query values", () => {
    expect(parsePos("rb")).toBe("RB");
    expect(parsePos("K")).toBe("QB");
    expect(parseView("draft")).toBe("draft");
    expect(parseView("x")).toBe("weekly");
  });
});

describe("live injury status on the public rankings", () => {
  it("drops players now ruled out to the bottom and re-numbers", async () => {
    const { applyLiveStatus } = await import("@/lib/expertRankings");
    const l = weeklyList(file, "QB")!;
    l.rows[0].sleeperId = "s1";
    const out = applyLiveStatus(l, new Map([["s1", "Out"]]), "2026-12-06T17:00:00Z");
    expect(out.rows.map((r) => [r.rank, r.name, r.note])).toEqual([[1, "Q2", "Questionable, 60% to play"], [2, "Q1", "Out"]]);
    expect(out.inactivesCheckedAt).toBe("2026-12-06T17:00:00Z");
    expect(applyLiveStatus(l, new Map(), "x")).toBe(l);
  });
});
