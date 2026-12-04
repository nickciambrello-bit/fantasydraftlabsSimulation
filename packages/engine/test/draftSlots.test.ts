import { describe, expect, it } from "vitest";
import { compareDraftSlots, replacementLevels, setupAtSlot, slotTrackRecord, startingLineup, type PlanSetup, type RoomPlayer } from "../src";

const SLOTS = ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "K", "DEF", "BN", "BN", "BN", "BN", "BN", "BN"];

function setup(): PlanSetup {
  const players: RoomPlayer[] = [];
  const add = (pos: string, count: number, top: number, step: number) => {
    for (let i = 0; i < count; i++) players.push({ id: `${pos}${i}`, name: `${pos} ${i}`, position: pos, team: null, weekly: Math.max(1, top - i * step), value: 0, rank: 0, sleeper_player_id: null });
  };
  add("QB", 30, 24, 0.35); add("RB", 70, 22, 0.3); add("WR", 80, 19, 0.2); add("TE", 30, 15, 0.4); add("K", 20, 9, 0.1); add("DEF", 20, 8, 0.1);
  const replacement = replacementLevels(players, SLOTS, 12);
  const score = (p: RoomPlayer) => (p.weekly - replacement[p.position!]) * (p.position === "K" || p.position === "DEF" ? 0.35 : 1);
  players.sort((a, b) => score(b) - score(a));
  players.forEach((p, i) => (p.rank = i + 1));
  const teams = Array.from({ length: 12 }, (_, i) => `t${i}`);
  const slotOdds = teams.map(() => teams.map(() => 1 / 12));
  const myKeeper = players.find((p) => p.id === "WR5")!;
  const theirKeeper = players.find((p) => p.id === "RB0")!;
  return {
    players: players.filter((p) => p !== myKeeper && p !== theirKeeper),
    keepers: [
      { teamId: "t2", round: 4, player: myKeeper },
      { teamId: "t7", round: 2, player: theirKeeper },
    ],
    teams, slotOdds, realOrder: null, pickOwners: {}, profiles: {}, slots: SLOTS, rounds: 15, replacement, userTeam: "t2", userSlot: null,
  };
}

describe("draft slot finder", () => {
  const s = setup();
  const result = compareDraftSlots(s, { runs: 8 });

  it("compares every slot with lineups, ranges and a plan per pick", () => {
    expect(result.slots.map((r) => r.slot)).toEqual(Array.from({ length: 12 }, (_, i) => i + 1));
    expect(result.ranked.length).toBe(12);
    expect(result.slots.find((r) => r.slot === result.best)!.vsBest.mean).toBe(0);
    for (const r of result.slots) {
      expect(r.starters.low).toBeLessThanOrEqual(r.starters.mean + 1e-9);
      expect(r.starters.high).toBeGreaterThanOrEqual(r.starters.mean - 1e-9);
      expect(r.vsBest.mean).toBeLessThanOrEqual(1e-9);
      expect(r.lineup.length).toBe(9); // starting spots only
      expect(r.picks.length).toBe(14); // 15 rounds minus the keeper's round
      expect(r.picks.some((p) => p.round === 4)).toBe(false);
      expect(r.odds).toBeCloseTo(1 / 12);
    }
    expect(result.byOdds).not.toBeNull();
  });

  it("puts your keeper on your own round-4 pick, which moves with the slot", () => {
    const one = result.slots.find((r) => r.slot === 1)!;
    const twelve = result.slots.find((r) => r.slot === 12)!;
    expect(one.keepers[0]).toMatchObject({ round: 4, overall: 48 });
    expect(twelve.keepers[0]).toMatchObject({ round: 4, overall: 37 });
    expect(one.picks[0].overall).toBe(1);
    expect(twelve.picks[0].overall).toBe(12);
    expect(one.lineup.some((l) => l.keeper && l.player?.id === "WR5")).toBe(true);
  });

  it("never lets anyone draft a kept player", () => {
    for (const r of result.slots) for (const p of r.picks) expect(p.players.every((x) => x.player.id !== "RB0" && x.player.id !== "WR5")).toBe(true);
  });

  it("keeps Sleeper's real order for the other teams when it exists", () => {
    const real = { ...s, realOrder: [...s.teams] };
    expect(setupAtSlot(real, 1).realOrder!.slice(0, 3)).toEqual(["t2", "t0", "t1"]);
    expect(setupAtSlot(real, 12).realOrder![11]).toBe("t2");
  });

  it("maps the past-season record onto other league sizes", () => {
    expect(slotTrackRecord(9, 12).pts).toBe(6.1);
    expect(slotTrackRecord(1, 10).pts).toBe(-6.1);
    expect(slotTrackRecord(10, 10).pts).toBe(1.8);
  });

  it("fills an empty starting spot at waiver level", () => {
    const { spots, total } = startingLineup([], SLOTS, s.replacement);
    expect(spots.every((x) => x.player === null)).toBe(true);
    expect(total).toBeGreaterThan(0);
  });
});
