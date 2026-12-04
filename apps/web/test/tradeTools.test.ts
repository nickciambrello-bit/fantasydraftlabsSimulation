import { describe, expect, it } from "vitest";
import type { LeagueTeam, SimWeek, TeamOutlook } from "@fantasy-labs/engine";
import { buildTradeContext, counterOffers, findTrades, tradeQuery, tradeWorth } from "@/lib/tradeTools";
import { summarizeTrade } from "@/lib/tradeHistory";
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

describe("trade history", () => {
  it("counts received players' starter points after the trade and names what picks became", () => {
    const weeks = [
      [{ roster_id: 1, matchup_id: 1, starters: ["p1"], players: ["p1"], points: 10, players_points: { p1: 10 } }],
      [{ roster_id: 2, matchup_id: 1, starters: ["p1"], players: ["p1"], points: 12, players_points: { p1: 12 } }],
      [{ roster_id: 2, matchup_id: 1, starters: [], players: ["p1"], points: 0, players_points: { p1: 30 } }],
    ];
    const row = summarizeTrade(
      { type: "trade", status: "complete", leg: 2, roster_ids: [1, 2], adds: { p1: 2 }, draft_picks: [{ season: "2026", round: 1, roster_id: 2, previous_owner_id: 2, owner_id: 1 }] },
      2025,
      weeks,
      (r) => `Team ${r}`,
      (id) => ({ name: id.toUpperCase(), position: "RB" }),
      () => "Rookie Star (RB)"
    );
    const two = row.sides.find((s) => s.rosterId === 2)!;
    expect(two.starterPoints).toBe(12); // week 2 as a starter; week 3 on the bench doesn't count
    const one = row.sides.find((s) => s.rosterId === 1)!;
    expect(one.picks[0]).toMatchObject({ season: 2026, round: 1, fromTeam: "Team 2", became: "Rookie Star (RB)" });
    expect(row.summary).toMatch(/Team 2 got 12 more starter points/);
  });
});
