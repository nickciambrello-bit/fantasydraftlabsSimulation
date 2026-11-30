import { describe, expect, it } from "vitest";
import { PLAN_STRATEGIES, replacementLevels, runStrategy, summarizeDraftPlan, type PlanSetup, type RoomPlayer } from "../src";

const SLOTS = ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "K", "DEF", "BN", "BN", "BN", "BN", "BN", "BN"];

function setup(): PlanSetup {
  const players: RoomPlayer[] = [];
  const add = (pos: string, count: number, top: number, step: number) => {
    for (let i = 0; i < count; i++) players.push({ id: `${pos}${i}`, name: `${pos} ${i}`, position: pos, team: null, weekly: Math.max(1, top - i * step), value: 0, rank: 0, sleeper_player_id: null });
  };
  add("QB", 30, 24, 0.35); add("RB", 70, 20, 0.25); add("WR", 80, 19, 0.2); add("TE", 30, 15, 0.4); add("K", 20, 9, 0.1); add("DEF", 20, 8, 0.1);
  const replacement = replacementLevels(players, SLOTS, 12);
  const score = (p: RoomPlayer) => (p.weekly - replacement[p.position!]) * (p.position === "K" || p.position === "DEF" ? 0.35 : 1);
  players.sort((a, b) => score(b) - score(a));
  players.forEach((p, i) => (p.rank = i + 1));
  const teams = Array.from({ length: 12 }, (_, i) => `t${i}`);
  const slotOdds = teams.map((_, i) => teams.map((_, j) => (i === j ? 0.7 : 0.3 / 11)));
  const keeper = players.find((p) => p.id === "WR5")!;
  return {
    players: players.filter((p) => p !== keeper),
    keepers: [{ teamId: "t2", round: 4, player: keeper }],
    teams, slotOdds, realOrder: null, pickOwners: { "2-t0": "t5" }, profiles: {}, slots: SLOTS, rounds: 15, replacement, userTeam: "t2", userSlot: 5,
  };
}

describe("draft plan", () => {
  it("ranks strategies and builds a pick-by-pick plan around the keeper", () => {
    const s = setup();
    const results = PLAN_STRATEGIES.slice(0, 4).map((strategy) => ({ strategy, runs: runStrategy(s, strategy, 10, 1) }));
    const plan = summarizeDraftPlan(s, results);
    expect(plan.strategies.length).toBe(4);
    expect(plan.best.mean).toBeGreaterThanOrEqual(plan.strategies[3].mean);
    // 15 rounds minus the round-4 keeper.
    expect(plan.rows.length).toBe(14);
    expect(plan.rows.some((r) => r.round === 4)).toBe(false);
    expect(plan.rows[0].overall).toBe(5);
    expect(plan.rows[0].targets[0].share).toBeGreaterThan(0);
    expect(plan.rows[0].pivot).toMatch(/take the best/);
    const rbStart = results.find((r) => r.strategy.id === "rb-rb-wr")!.runs;
    expect(rbStart.every((r) => r.picks[0].player.position === "RB" && r.picks[2].player.position === "WR")).toBe(true);
  });
});
