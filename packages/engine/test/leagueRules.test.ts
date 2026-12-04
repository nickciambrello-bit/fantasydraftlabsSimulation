import { describe, expect, it } from "vitest";
import { drawLottery, simulateRestOfSeason, type LeagueTeam, type SimWeek } from "../src";

// 8 one-player teams: T0 worst record and lowest projection ... T7 best.
// T1 has the most points of all,
// to tell "standings" apart from "points".
function league8() {
  const proj = new Map<string, number>();
  const teams: LeagueTeam[] = Array.from({ length: 8 }, (_, i) => {
    proj.set(`q${i}`, 10 + i * 2);
    return { id: `T${i}`, players: [{ id: `q${i}`, position: "QB" }], wins: i, losses: 7 - i, ties: 0, pointsFor: i === 1 ? 2000 : 100 * i };
  });
  const wk = (w: number, m: [string, string][] = []): SimWeek => ({ week: w, projections: proj, matchups: m });
  return { teams, wk };
}
const base = (wk: (w: number) => SimWeek) => ({ slots: ["QB"], playoffTeams: 4, regularWeeks: [] as SimWeek[], playoffWeeks: [wk(15), wk(16)], sims: 400, seed: 7 });
const valid = (out: { slotOdds: number[] }[]) => {
  for (const t of out) expect(t.slotOdds.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 8);
  for (let s = 0; s < out.length; s++) expect(out.reduce((a, t) => a + t.slotOdds[s], 0)).toBeCloseTo(1, 8);
};

describe("draft order rules", () => {
  it("standings: reverse regular-season record, playoffs ignored", () => {
    const { teams, wk } = league8();
    const out = simulateRestOfSeason(teams, { ...base(wk), draftOrder: "standings" });
    valid(out);
    out.forEach((t, i) => expect(t.slotOdds[i]).toBe(1)); // T0 picks 1st ... T7 picks 8th
  });

  it("points: fewest points picks first", () => {
    const { teams, wk } = league8();
    const out = simulateRestOfSeason(teams, { ...base(wk), draftOrder: "points" });
    valid(out);
    expect(out[0].slotOdds[0]).toBe(1); // T0: 0 points
    expect(out[1].slotOdds[7]).toBe(1); // T1: 2,000 points picks last despite its record
  });

  it("consolation: the best non-playoff team wins its bracket and picks first", () => {
    const { teams, wk } = league8();
    const out = simulateRestOfSeason(teams, { ...base(wk), sims: 2000, draftOrder: "consolation" });
    valid(out);
    // Only non-playoff teams can win it, and the strongest of them wins most often.
    expect(out.slice(4).reduce((a, t) => a + t.slotOdds[0], 0)).toBe(0);
    expect(out[3].slotOdds[0]).toBeGreaterThan(out[0].slotOdds[0]);
    expect(out[3].slotOdds[0]).toBeGreaterThan(0.3);
  });

  it("random: every team equally likely to pick anywhere", () => {
    const { teams, wk } = league8();
    const out = simulateRestOfSeason(teams, { ...base(wk), sims: 8000, draftOrder: "random" });
    valid(out);
    for (const t of out) for (const p of t.slotOdds) expect(p).toBeGreaterThan(0.09);
  });

  it("reverse is unchanged by the new options", () => {
    const { teams, wk } = league8();
    const a = simulateRestOfSeason(teams, base(wk));
    const b = simulateRestOfSeason(teams, { ...base(wk), draftOrder: "reverse", medianGame: false });
    expect(b).toEqual(a);
  });
});

describe("median game", () => {
  it("adds a win each week for the top half of scorers", () => {
    const { teams, wk } = league8();
    const reg = [wk(14, [["T0", "T1"], ["T2", "T3"], ["T4", "T5"], ["T6", "T7"]])];
    const opts = { ...base(wk), regularWeeks: reg, sims: 3000 };
    const off = simulateRestOfSeason(teams, opts);
    const on = simulateRestOfSeason(teams, { ...opts, medianGame: true });
    const total = (o: { meanWins: number }[]) => o.reduce((s, t) => s + t.meanWins, 0);
    expect(total(on) - total(off)).toBeCloseTo(4, 8); // 8 teams: 4 extra wins a week
    expect(on[7].meanWins - off[7].meanWins).toBeGreaterThan(on[0].meanWins - off[0].meanWins);
  });
});

describe("drawing lottery", () => {
  it("is a valid lottery; worse teams get better odds; non-lottery teams keep their slot", () => {
    const L = drawLottery(12, 6, 4, [], { draws: 20000, seed: 1 });
    for (const row of L) expect(row.reduce((a, b) => a + b, 0)).toBeCloseTo(1, 8);
    for (let s = 0; s < 12; s++) expect(L.reduce((a, r) => a + r[s], 0)).toBeCloseTo(1, 8);
    expect(L[0][0]).toBeGreaterThan(L[5][0]);
    expect(L[0][0]).toBeCloseTo(6 / 21, 1);
    for (let r = 6; r < 12; r++) expect(L[r][r]).toBe(1);
    // Picks 5 and 6 aren't drawn: they go to the two lottery teams left, in order.
    expect(L[0][0] + L[0][1] + L[0][2] + L[0][3] + L[0][4]).toBeCloseTo(1, 8);
  });

  it("equal weights give equal odds; custom weights are used", () => {
    const eq = drawLottery(6, 6, 1, [1, 1, 1, 1, 1, 1], { draws: 30000 });
    for (let r = 0; r < 6; r++) expect(eq[r][0]).toBeCloseTo(1 / 6, 1);
    const w = drawLottery(4, 4, 1, [70, 10, 10, 10], { draws: 30000 });
    expect(w[0][0]).toBeCloseTo(0.7, 1);
  });

  it("works through the season sim", () => {
    const { teams, wk } = league8();
    const out = simulateRestOfSeason(teams, { ...base(wk), draftOrder: "standings", lottery: drawLottery(8, 4, 2) });
    valid(out);
    expect(out[4].slotOdds[4]).toBe(1); // T4 is outside the 4-team lottery
  });
});

describe("post-draft odds", () => {
  it("better drafted rosters get better odds, and the odds add up", async () => {
    const { postDraftOdds } = await import("../src");
    const rosters: Record<string, { id: string; position: string; weekly: number }[]> = {};
    for (let t = 0; t < 8; t++) rosters[`T${t}`] = [{ id: `q${t}`, position: "QB", weekly: 14 + t }, { id: `r${t}`, position: "RB", weekly: 10 + t }];
    const out = postDraftOdds(rosters, ["QB", "RB"], { playoffTeams: 4, sims: 1500 });
    expect(out.reduce((s, o) => s + o.titlePct, 0)).toBeCloseTo(100, 5);
    expect(out.reduce((s, o) => s + o.playoffPct, 0)).toBeCloseTo(400, 5);
    const byId = new Map(out.map((o) => [o.teamId, o]));
    expect(byId.get("T7")!.titlePct).toBeGreaterThan(byId.get("T0")!.titlePct);
    expect(byId.get("T7")!.weekly).toBeCloseTo(38, 0); // QB 21 + RB 17
  });
});
