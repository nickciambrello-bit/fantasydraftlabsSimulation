import { describe, expect, it } from "vitest";
import { createRng, recommendPick, rosterScore, replacementLevels, sampleDraftOrder, snakePicks, type RoomPlayer } from "../src";

const SLOTS = ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "K", "DEF", "BN", "BN", "BN", "BN", "BN", "BN"];

function pool(): RoomPlayer[] {
  const out: RoomPlayer[] = [];
  const add = (pos: string, count: number, top: number, step: number) => {
    for (let i = 0; i < count; i++) out.push({ id: `${pos}${i}`, name: `${pos} ${i}`, position: pos, team: null, weekly: Math.max(1, top - i * step), value: 0, rank: 0, sleeper_player_id: `${pos}${i}` });
  };
  add("QB", 30, 24, 0.35);
  add("RB", 70, 20, 0.25);
  add("WR", 80, 19, 0.2);
  add("TE", 30, 15, 0.4);
  add("K", 20, 9, 0.1);
  add("DEF", 20, 8, 0.1);
  const repl = replacementLevels(out, SLOTS, 12);
  for (const p of out) p.value = (p.weekly - repl[p.position!]) * 14;
  out.sort((a, b) => b.value - a.value);
  out.forEach((p, i) => (p.rank = i + 1));
  return out;
}

describe("draft room", () => {
  it("scores an empty roster at replacement level and rewards real starters", () => {
    const players = pool();
    const repl = replacementLevels(players, SLOTS, 12);
    const empty = rosterScore([], SLOTS, repl);
    const withStar = rosterScore([players.find((p) => p.id === "RB0")!], SLOTS, repl);
    expect(empty).toBeGreaterThan(50);
    expect(withStar - empty).toBeGreaterThan(5);
  });

  it("builds snake picks with traded picks moved to their new owner", () => {
    const picks = snakePicks(["a", "b", "c"], 3, (round, t) => (round === 2 && t === "a" ? "c" : t));
    expect(picks.map((p) => p.teamId).join("")).toBe("abc" + "cbc" + "abc");
    expect(picks[5].original).toBe("a");
  });

  it("samples a full draft order that follows the odds", () => {
    const odds = [
      [0.9, 0.1, 0],
      [0.1, 0.8, 0.1],
      [0, 0.1, 0.9],
    ];
    const rng = createRng(1);
    let first = 0;
    for (let i = 0; i < 500; i++) {
      const order = sampleDraftOrder(odds, rng);
      expect([...order].sort().join()).toBe("0,1,2");
      if (order[0] === 0) first++;
    }
    expect(first).toBeGreaterThan(400);
  });

  it("recommends a strong starter early and never a kicker in round 1", () => {
    const players = pool();
    const repl = replacementLevels(players, SLOTS, 12);
    const teams = Array.from({ length: 12 }, (_, i) => `t${i}`);
    const picks = snakePicks(teams, 15).slice(4);
    const rosters = Object.fromEntries(teams.map((t) => [t, [] as RoomPlayer[]]));
    const taken = players.slice(0, 4);
    const available = players.slice(4);
    const rec = recommendPick({ available, rosters, picks, userTeam: "t4", profiles: {}, slots: SLOTS, rounds: 15, replacement: repl, rollouts: 12, seed: 3 });
    expect(taken.length).toBe(4);
    expect(rec.results.length).toBeGreaterThan(3);
    expect(["QB", "RB", "WR", "TE"]).toContain(rec.results[0].player.position);
    expect(rec.nextPick?.overall).toBe(20);
    for (const r of rec.results) if (r.survival !== null) expect(r.survival).toBeGreaterThanOrEqual(0);
    // Same seed, same answer.
    const again = recommendPick({ available, rosters, picks, userTeam: "t4", profiles: {}, slots: SLOTS, rounds: 15, replacement: repl, rollouts: 12, seed: 3 });
    expect(again.results[0].player.id).toBe(rec.results[0].player.id);
  });
});

describe("availability at your next pick", () => {
  it("top players are gone, deep players are there, and it stops at your pick", async () => {
    const { availabilityAtNextPick } = await import("../src");
    const players = pool();
    const teams = Array.from({ length: 12 }, (_, i) => `t${i}`);
    const picks = snakePicks(teams, 15);
    const res = availabilityAtNextPick({ available: players, rosters: {}, picks, userTeam: "t5", profiles: {}, rounds: 15, rollouts: 100, seed: 1 });
    expect(res.pick?.overall).toBe(6);
    expect(res.picksBefore).toBe(5);
    // The No. 1 player is likelier to be gone than the 60th, and nobody past the considered pool goes.
    expect(res.chance.get(players[0].id)!).toBeLessThan(res.chance.get(players[60].id)!);
    expect(res.chance.get(players[players.length - 1].id)).toBe(1);
    // Five picks ahead: on average five players disappear.
    const expectedGone = players.reduce((s, p) => s + (1 - res.chance.get(p.id)!), 0);
    expect(expectedGone).toBeCloseTo(5, 5);
  });

  it("is certain when you're on the clock and empty when you have no picks left", async () => {
    const { availabilityAtNextPick } = await import("../src");
    const players = pool();
    const picks = snakePicks(["a", "b"], 2);
    expect(availabilityAtNextPick({ available: players, rosters: {}, picks, userTeam: "a", profiles: {}, rounds: 2 }).chance.get(players[0].id)).toBe(1);
    expect(availabilityAtNextPick({ available: players, rosters: {}, picks, userTeam: "z", profiles: {}, rounds: 2 }).pick).toBeNull();
  });
});

describe("league positional draft curve", () => {
  it("averages where the k-th player at each position went, and re-orders the board toward it", async () => {
    const { positionPickCurve, leagueMarketOrder } = await import("../src");
    const curve = positionPickCurve([
      ["RB", "WR", "RB", "QB"],
      ["WR", "RB", "RB", "WR"],
    ]);
    expect(curve.RB).toEqual([1.5, 3]);
    expect(curve.QB).toEqual([4]);
    // By value a QB is first, but this league takes QBs late.
    const board = [
      { rank: 1, name: "q", position: "QB", sleeper_player_id: null },
      { rank: 2, name: "r", position: "RB", sleeper_player_id: null },
      { rank: 3, name: "w", position: "WR", sleeper_player_id: null },
    ];
    expect(leagueMarketOrder(board, curve, 1).map((p) => p.name)).toEqual(["r", "w", "q"]);
    expect(leagueMarketOrder(board, curve, 0).map((p) => p.name)).toEqual(["q", "r", "w"]);
    expect(leagueMarketOrder(board, curve, 1).map((p) => p.rank)).toEqual([1, 2, 3]);
  });
});
