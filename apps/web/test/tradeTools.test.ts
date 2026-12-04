import { describe, expect, it } from "vitest";
import type { LeagueTeam, SimWeek, TeamOutlook } from "@fantasy-labs/engine";
import { buildTradeContext, counterOffers, findTrades, tradeQuery, tradeWorth } from "@/lib/tradeTools";
import { gradeFor, gradeTrade, pickRoundValues, type DraftInfo, type SeasonWeeks } from "@/lib/tradeHistory";
import { DEFAULT_RULES } from "@/lib/leagueRules";

// Two-QB/two-RB league with one-slot lineups so a 2-for-1 forces a drop.
const SLOTS = ["QB", "RB", "BN"];
function setup(champ: Record<string, number> = { A: 30, B: 30, C: 2 }) {
  const proj = new Map<string, number>([
    ["Aqb", 20], ["Aqb2", 18], ["Arb", 8],
    ["Bqb", 12], ["Brb", 16], ["Brb2", 15],
    ["Cqb", 10], ["Crb", 20], ["Crb2", 6],
  ]);
  const pos = (id: string) => (id.includes("qb") ? "QB" : "RB");
  const team = (id: string, players: string[]): LeagueTeam => ({ id, players: players.map((p) => ({ id: p, position: pos(p) })), wins: 5, losses: 5, ties: 0, pointsFor: 1000 });
  const teams = [team("A", ["Aqb", "Aqb2", "Arb"]), team("B", ["Bqb", "Brb", "Brb2"]), team("C", ["Cqb", "Crb", "Crb2"])];
  const weeks: SimWeek[] = [1, 2, 3].map((w) => ({ week: w, projections: proj, matchups: [] }));
  const outlook = (id: string): TeamOutlook => ({ id, playoffPct: 50, champPct: champ[id], meanWins: 7, starterPoints: 0, playoffStarterPoints: 0, slotOdds: [1 / 3, 1 / 3, 1 / 3] });
  const pickOwner = new Map<string, string>();
  for (const t of ["A", "B", "C"]) for (let r = 1; r <= 3; r++) pickOwner.set(`${r}-${t}`, t);
  const ctx = buildTradeContext({
    teams,
    weeks,
    slots: SLOTS,
    keepers: 0,
    draftRounds: 3,
    rules: DEFAULT_RULES,
    keptThisYear: new Set(),
    draftedRound: new Map(),
    nextSeasonValue: () => 0,
    keeperCostRound: () => 1,
    outlooks: new Map(["A", "B", "C"].map((id) => [id, outlook(id)])),
    pickOwner,
  });
  return ctx;
}

describe("trade worth", () => {
  it("a QB-for-RB swap between a QB-rich and an RB-rich team helps both", () => {
    const ctx = setup();
    const w = tradeWorth(ctx, { teamA: "A", teamB: "B", aGives: ["Aqb2"], bGives: ["Brb2"], aPicks: [], bPicks: [] });
    expect(w.a.now).toBeCloseTo((15 - 8) * 3, 6); // A's RB slot: 8 -> 15
    expect(w.b.now).toBeCloseTo((18 - 12) * 3, 6); // B's QB slot: 12 -> 18
  });

  it("a 2-for-1 makes the receiving team drop its weakest player, and counts it", () => {
    const ctx = setup();
    const w = tradeWorth(ctx, { teamA: "A", teamB: "B", aGives: ["Aqb2", "Arb"], bGives: ["Brb"], aPicks: [], bPicks: [] });
    // QB, RB and one bench spot -> 3 players max. B goes to 4.
    expect(ctx.limit.size).toBe(3);
    // B gets Aqb2 + Arb for Brb and must cut one: its own weakest (Bqb, now behind Aqb2), not a player it just got.
    expect(w.b.dropped).toEqual(["Bqb"]);
    expect(w.b.now).toBeCloseTo((18 + 15 - (12 + 16)) * 3, 6);
  });

  it("teams out of the race count this season at a quarter", () => {
    const ctx = setup();
    const w = tradeWorth(ctx, { teamA: "A", teamB: "C", aGives: ["Aqb2"], bGives: ["Crb"], aPicks: [], bPicks: [] });
    expect(w.b.worth).toBeCloseTo(w.b.now * 0.25, 6);
  });
});

describe("counter-offers", () => {
  it("suggest an addition from the side that comes out ahead, and even it out", () => {
    const ctx = setup();
    const lopsided = { teamA: "A", teamB: "B", aGives: ["Arb"], bGives: ["Brb"], aPicks: [], bPicks: [] };
    const base = tradeWorth(ctx, lopsided);
    expect(base.a.worth).toBeGreaterThan(base.b.worth);
    const offers = counterOffers(ctx, lopsided);
    expect(offers.length).toBeGreaterThan(0);
    expect(offers[0].from).toBe("a");
    const gap = (w: typeof base) => Math.abs(w.a.worth - w.b.worth);
    expect(gap(offers[0].worth)).toBeLessThan(gap(base));
  });

  it("say nothing for a fair trade", () => {
    const ctx = setup();
    expect(counterOffers(ctx, { teamA: "A", teamB: "B", aGives: [], bGives: [], aPicks: ["1-A"], bPicks: ["1-B"] })).toEqual([]);
  });
});

describe("trade finder", () => {
  it("only returns deals both teams gain from", () => {
    const ctx = setup();
    const ideas = findTrades(ctx, "A", { minGain: 1 });
    expect(ideas.length).toBeGreaterThan(0);
    for (const i of ideas) {
      expect(i.worth.a.worth).toBeGreaterThanOrEqual(1);
      expect(i.worth.b.worth).toBeGreaterThanOrEqual(1);
      expect(i.trade.teamA).toBe("A");
    }
    expect(tradeQuery(ideas[0].trade)).toContain("team=A");
  });
});

describe("trade history grades", () => {
  const m = (rid: number, starters: string[], pts: Record<string, number>) => ({ roster_id: rid, matchup_id: 1, starters, players: Object.keys(pts), points: Object.values(pts).reduce((a, b) => a + b, 0), players_points: pts });
  const name = (r: number) => `Team ${r}`;
  const player = (id: string) => ({ name: id.toUpperCase(), position: "RB" });

  it("grades by share of value against an even split", () => {
    expect(gradeFor(70, 2, 200)).toBe("A");
    expect(gradeFor(58, 2, 200)).toBe("B");
    expect(gradeFor(50, 2, 200)).toBe("C");
    expect(gradeFor(40, 2, 200)).toBe("D");
    expect(gradeFor(20, 2, 200)).toBe("F");
    expect(gradeFor(90, 2, 10)).toBeNull(); // too early
  });

  it("counts starter points since the trade, across seasons, and values unused picks at the round's typical worth", () => {
    // 2025: trade in week 2. Team 2 gets p1 (starts weeks 2 and 4, benched week 3).
    // 2026: Team 2 keeps p1 and starts him week 1.
    const s2025: SeasonWeeks = { season: 2025, weeks: [[m(2, ["p1"], { p1: 50 })], [m(2, ["p1"], { p1: 12 })], [m(2, [], { p1: 30 })], [m(2, ["p1"], { p1: 20 })]] };
    const s2026: SeasonWeeks = { season: 2026, weeks: [[m(2, ["p1"], { p1: 18 })]] };
    const drafts = new Map<number, DraftInfo>();
    const row = gradeTrade(
      { type: "trade", status: "complete", leg: 2, roster_ids: [1, 2], adds: { p1: 2 }, draft_picks: [{ season: "2027", round: 1, roster_id: 2, previous_owner_id: 2, owner_id: 1 }] },
      2025,
      [s2026, s2025],
      drafts,
      () => 40,
      name,
      player
    );
    const two = row.sides.find((s) => s.rosterId === 2)!;
    expect(two.starterPoints).toBe(50); // 12 + 20 + 18; week 1 was before the trade, week 3 on the bench
    const one = row.sides.find((s) => s.rosterId === 1)!;
    expect(one.picks[0]).toMatchObject({ season: 2027, round: 1, fromTeam: "Team 2", became: null, value: 40, estimated: true });
    expect(row.score).toBe("Team 1 40 – Team 2 50");
    expect(two.share).toBeCloseTo(55.6, 1);
    expect(two.grade).toBe("C");
    expect(row.timeline.map((t) => `${t.season}-${t.week}`)).toEqual(["2025-2", "2025-3", "2025-4", "2026-1"]);
    expect(row.checkpoints.map((c) => c.label)).toEqual(["Now"]); // short test seasons: no 4-weeks-in or end-of-season marks
  });

  it("switches a used pick to the drafted player's points for the team that picked", () => {
    const s2025: SeasonWeeks = { season: 2025, weeks: [[m(2, ["vet"], { vet: 10 })], [m(2, ["vet"], { vet: 10 })]] };
    // 2026 draft: Team 1 used Team 2's round-1 pick (slot 5) on "rook", who scores 60 + 60.
    const s2026: SeasonWeeks = { season: 2026, weeks: [[m(1, ["rook"], { rook: 60 })], [m(1, ["rook"], { rook: 60 })]] };
    const drafts = new Map<number, DraftInfo>([
      [2026, { slotOf: new Map([[2, 5]]), picks: [{ round: 1, pick_no: 5, draft_slot: 5, roster_id: 1, player_id: "rook", is_keeper: false, metadata: { first_name: "Rook", last_name: "Ie", position: "WR" } }] }],
    ]);
    const row = gradeTrade(
      { type: "trade", status: "complete", leg: 1, roster_ids: [1, 2], adds: { vet: 2 }, draft_picks: [{ season: "2026", round: 1, roster_id: 2, previous_owner_id: 2, owner_id: 1 }] },
      2025,
      [s2025, s2026],
      drafts,
      () => 100,
      name,
      player
    );
    const one = row.sides.find((s) => s.rosterId === 1)!;
    // 2 of a 2-week season played: no expected points left, 120 actual.
    expect(one.picks[0]).toMatchObject({ became: "Rook Ie (WR)", value: 120, estimated: false });
    expect(one.grade).toBe("A");
    // Before the 2026 season the pick counted at its typical 100 vs the vet's 20.
    expect(row.timeline[0].shares[0]).toBeGreaterThan(80);
  });

  it("learns the typical value of a pick by round from finished seasons", () => {
    const weeks = Array.from({ length: 14 }, () => [m(1, ["a"], { a: 10 }), m(2, ["b"], { b: 5 })]);
    const picks = ["a", "b", "a", "b", "a", "b", "a", "b"].map((id, i) => ({ round: 1, pick_no: i + 1, draft_slot: i + 1, roster_id: id === "a" ? 1 : 2, player_id: id, is_keeper: false, metadata: {} }));
    const value = pickRoundValues([{ season: 2025, weeks }], new Map([[2025, { picks, slotOf: new Map() }]]));
    expect(value(1)).toBe(105); // (140 + 70) / 2
    expect(value(9)).toBeGreaterThan(0); // no data: generic curve
  });
});
