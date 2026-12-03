import { describe, expect, it } from "vitest";
import { buildLiveState, buildPool, draftBoard, parseDraftId, rosterNeeds, type LiveDraft, type LivePick } from "@/lib/liveDraft";
import type { RoomPlayer } from "@fantasy-labs/engine";

const SLOTS = ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "K", "DEF", "BN", "BN"];
const P = (id: string, position: string, weekly: number): RoomPlayer => ({ id, sleeper_player_id: id, name: `${position} ${id}`, position, team: null, weekly, value: 0, rank: 0 });

function players() {
  const out: RoomPlayer[] = [];
  for (const [pos, top] of [["QB", 22], ["RB", 18], ["WR", 17], ["TE", 12], ["K", 8], ["DEF", 7]] as const)
    for (let i = 0; i < 20; i++) out.push(P(`${pos}${i}`, pos, top - i * 0.4));
  return out.sort((a, b) => b.weekly - a.weekly);
}

const replacement = { QB: 17, RB: 12, WR: 12, TE: 8, K: 7, DEF: 6 };

function setup(keepers: { teamId: string; round: number; id: string }[] = []) {
  const all = players();
  const kept = new Set(keepers.map((k) => k.id));
  return {
    players: all.filter((p) => !kept.has(p.id)),
    keepers: keepers.map((k) => ({ teamId: k.teamId, round: k.round, source: "saved" as const, player: all.find((p) => p.id === k.id)! })),
    replacement,
    draftSeason: 2027,
    sleeperLeagueId: "L1",
    userTeam: "2",
    userSleeperId: "u2",
    pickOwners: {} as Record<string, string>,
  };
}

const draft = (over: Partial<LiveDraft> = {}): LiveDraft => ({
  draft_id: "D1",
  league_id: "L1",
  season: "2027",
  status: "drafting",
  type: "snake",
  settings: { teams: 3, rounds: 3 },
  draft_order: { u1: 1, u2: 2, u3: 3 },
  slot_to_roster_id: { "1": 1, "2": 2, "3": 3 },
  ...over,
});
const pick = (pick_no: number, roster_id: number, player_id: string, is_keeper = false): LivePick => ({ pick_no, round: Math.ceil(pick_no / 3), draft_slot: 0, roster_id, player_id, is_keeper });

describe("draft day", () => {
  it("reads a draft id from a pasted Sleeper link", () => {
    expect(parseDraftId("https://sleeper.com/draft/nfl/1180366895284842496")).toBe("1180366895284842496");
    expect(parseDraftId("hello")).toBeNull();
  });

  it("builds snake, third-round-reversal and linear boards with traded picks", () => {
    const order = (b: ReturnType<typeof draftBoard>) => b.map((p) => p.teamId).join("");
    expect(order(draftBoard(["a", "b", "c"], 4))).toBe("abc" + "cba" + "abc" + "cba");
    expect(order(draftBoard(["a", "b", "c"], 4, { reversalRound: 3 }))).toBe("abc" + "cba" + "cba" + "abc");
    expect(order(draftBoard(["a", "b", "c"], 2, { type: "linear" }))).toBe("abcabc");
    expect(order(draftBoard(["a", "b", "c"], 2, { ownerOf: (r, t) => (r === 2 && t === "a" ? "b" : t) }))).toBe("abccbb");
  });

  it("follows picks as they're made: on the clock, rosters, best available", () => {
    const s = setup();
    const pool = buildPool(s);
    const state = buildLiveState({ setup: s, draft: draft(), picks: [pick(1, 1, "QB0"), pick(2, 2, "RB0")], pool, leagueIds: ["L1"] });
    expect(state.onClock?.overall).toBe(3);
    expect(state.onClock?.teamId).toBe("3");
    expect(state.rosters["2"].map((p) => p.id)).toEqual(["RB0"]);
    expect(state.available.find((p) => p.id === "QB0" || p.id === "RB0")).toBeUndefined();
    expect(state.userTeam).toBe("2");
    expect(state.recent[0].player.id).toBe("RB0");
  });

  it("holds expected keepers off the board until Sleeper shows them, and frees them if not kept", () => {
    const s = setup([{ teamId: "3", round: 2, id: "WR0" }]);
    const pool = buildPool(s);
    expect(pool.some((p) => p.id === "WR0")).toBe(true);
    const before = buildLiveState({ setup: s, draft: draft(), picks: [], pool, leagueIds: ["L1"] });
    expect(before.pendingKeepers.map((k) => [k.player.id, k.pick.overall])).toEqual([["WR0", 4]]);
    expect(before.available.some((p) => p.id === "WR0")).toBe(false);
    expect(before.remaining.some((p) => p.overall === 4)).toBe(false);
    expect(before.rosters["3"].map((p) => p.id)).toEqual(["WR0"]);

    // Sleeper shows a different keeper for team 3: WR0 goes back on the board.
    const after = buildLiveState({ setup: s, draft: draft(), picks: [pick(4, 3, "TE0", true)], pool, leagueIds: ["L1"] });
    expect(after.pendingKeepers).toHaveLength(0);
    expect(after.available.some((p) => p.id === "WR0")).toBe(true);
    expect(after.made.get(4)?.keeper).toBe(true);
  });

  it("only expects keepers in this league's upcoming draft", () => {
    const s = setup([{ teamId: "3", round: 2, id: "WR0" }]);
    const pool = buildPool(s);
    expect(buildLiveState({ setup: s, draft: draft({ season: "2026", status: "complete" }), picks: [], pool, leagueIds: ["L1"] }).pendingKeepers).toHaveLength(0);
    const mock = buildLiveState({ setup: s, draft: draft({ league_id: null, slot_to_roster_id: null }), picks: [], pool, leagueIds: ["L1"] });
    expect(mock.pendingKeepers).toHaveLength(0);
    expect(mock.inLeague).toBe(false);
    // In a Sleeper mock your slot comes from the draft order.
    expect(mock.userTeam).toBe("slot-2");
  });

  it("trusts Sleeper on who made a pick, and shows unknown players by name", () => {
    const s = setup();
    const pool = buildPool(s);
    const picks: LivePick[] = [{ ...pick(1, 3, "9999"), metadata: { first_name: "New", last_name: "Rookie", position: "RB" } }];
    const state = buildLiveState({ setup: s, draft: draft(), picks, pool, leagueIds: ["L1"] });
    const m = state.made.get(1)!;
    expect(m.pick.teamId).toBe("3");
    expect(m.player.name).toBe("New Rookie");
    expect(m.known).toBe(false);
    expect(state.rosters["3"]).toHaveLength(1);
  });

  it("replays a finished draft up to a chosen pick", () => {
    const s = setup();
    const pool = buildPool(s);
    const picks = [pick(1, 1, "QB0"), pick(2, 2, "RB0"), pick(3, 3, "WR0"), pick(4, 3, "TE0")];
    const done = buildLiveState({ setup: s, draft: draft({ status: "complete" }), picks, pool, leagueIds: ["L1"] });
    expect(done.onClock).toBeNull();
    const mid = buildLiveState({ setup: s, draft: draft({ status: "complete" }), picks, pool, leagueIds: ["L1"], upTo: 2 });
    expect(mid.onClock?.overall).toBe(3);
    expect(mid.available.some((p) => p.id === "WR0")).toBe(true);
  });

  it("lists the starting spots a roster still needs", () => {
    const needs = rosterNeeds([P("a", "QB", 20), P("b", "RB", 15), P("c", "RB", 14), P("d", "RB", 13)], SLOTS);
    expect(needs).toEqual(expect.arrayContaining(["WR", "TE", "K", "DEF"]));
    expect(needs).not.toContain("FLEX");
    expect(needs).not.toContain("QB");
  });
});
