import { describe, expect, it } from "vitest";
import { buildLiveState, buildPool, type LiveDraft, type LivePick } from "@/lib/liveDraft";
import { playRehearsal, rehearsalReport, type MyRehearsalPick } from "@/lib/rehearsal";
import type { RoomPlayer } from "@fantasy-labs/engine";

const SLOTS = ["QB", "RB", "WR", "TE", "FLEX", "BN"];
const P = (id: string, position: string, weekly: number): RoomPlayer => ({ id, sleeper_player_id: id, name: `${position} ${id}`, position, team: null, weekly, value: 0, rank: 0 });

function setup(keepers: { teamId: string; round: number; id: string }[] = []) {
  const all: RoomPlayer[] = [];
  for (const [pos, top] of [["QB", 22], ["RB", 18], ["WR", 17], ["TE", 12]] as const) for (let i = 0; i < 15; i++) all.push(P(`${pos}${i}`, pos, top - i * 0.5));
  all.sort((a, b) => b.weekly - a.weekly);
  const kept = new Set(keepers.map((k) => k.id));
  return {
    players: all.filter((p) => !kept.has(p.id)),
    keepers: keepers.map((k) => ({ teamId: k.teamId, round: k.round, source: "saved" as const, player: all.find((p) => p.id === k.id)! })),
    replacement: { QB: 15, RB: 10, WR: 10, TE: 6 },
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
  season: "2026",
  status: "complete",
  type: "snake",
  settings: { teams: 3, rounds: 3 },
  draft_order: { u1: 1, u2: 2, u3: 3 },
  slot_to_roster_id: { "1": 1, "2": 2, "3": 3 },
  ...over,
});
const pick = (pick_no: number, roster_id: number, player_id: string, is_keeper = false): LivePick => ({ pick_no, round: Math.ceil(pick_no / 3), draft_slot: 0, roster_id, player_id, is_keeper });
// Snake with 3 teams: 1 2 3 | 3 2 1 | 1 2 3
const REAL = [pick(1, 1, "QB0"), pick(2, 2, "RB0"), pick(3, 3, "WR0"), pick(4, 3, "RB1"), pick(5, 2, "WR1"), pick(6, 1, "TE0"), pick(7, 1, "RB2"), pick(8, 2, "QB1"), pick(9, 3, "WR2")];
const mine = (playerId: string): MyRehearsalPick => ({ playerId, coachTopId: null, coachTopName: null, seconds: 10, timedOut: false });

function base(s = setup(), d = draft(), realPicks = REAL) {
  return { setup: s, draft: d, pool: buildPool(s), leagueIds: ["L1"], realPicks, myTeam: "2", profiles: {}, opponents: "real" as const, seed: "t" };
}

describe("draft-night dress rehearsal", () => {
  it("plays the real picks up to your turn, then waits for you", () => {
    const run = playRehearsal({ ...base(), mine: {} });
    expect(run.picks.map((p) => p.player_id)).toEqual(["QB0"]);
    expect(run.state.onClock?.overall).toBe(2);
    expect(run.state.onClock?.teamId).toBe("2");
    expect(run.done).toBe(false);
  });

  it("when you take someone else's real pick, that team picks by its habits instead", () => {
    // You take WR0, the player team 3 really took at pick 3.
    const run = playRehearsal({ ...base(), mine: { 2: mine("WR0") } });
    expect(run.picks.map((p) => p.player_id).slice(0, 2)).toEqual(["QB0", "WR0"]);
    expect(run.changed).toEqual([3]);
    const three = run.picks.find((p) => p.pick_no === 3)!;
    expect(three.player_id).not.toBe("WR0");
    expect(String(three.roster_id)).toBe("3");
    // Pick 4 (RB1) is still there, so team 3 repeats its real pick.
    expect(run.picks.find((p) => p.pick_no === 4)?.player_id).toBe("RB1");
    expect(run.state.onClock?.overall).toBe(5);
  });

  it("finishes the draft once all your picks are in and is the same every time", () => {
    const all = { 2: mine("RB0"), 5: mine("WR1"), 8: mine("QB1") };
    const a = playRehearsal({ ...base(), mine: all });
    const b = playRehearsal({ ...base(), mine: all });
    expect(a.done).toBe(true);
    expect(a.picks).toHaveLength(9);
    expect(a.picks.map((p) => p.player_id)).toEqual(REAL.map((p) => p.player_id));
    expect(b.picks).toEqual(a.picks);
    expect(a.state.rosters["2"].map((p) => p.id)).toEqual(["RB0", "WR1", "QB1"]);
  });

  it("can ignore the real picks and have every team draft by its habits", () => {
    const run = playRehearsal({ ...base(), opponents: "habits", mine: {} });
    expect(run.picks).toHaveLength(1);
    expect(run.picks[0].pick_no).toBe(1);
  });

  it("rehearses an upcoming draft with no picks yet, holding expected keepers off the board", () => {
    const s = setup([{ teamId: "3", round: 1, id: "QB0" }]);
    const run = playRehearsal({ ...base(s, draft({ season: "2027", status: "pre_draft" }), []), mine: {} });
    // Team 3's keeper sits at pick 3, so pick 1 is made and then it's you at 2.
    expect(run.state.onClock?.overall).toBe(2);
    expect(run.state.available.some((p) => p.id === "QB0")).toBe(false);
    const done = playRehearsal({ ...base(s, draft({ season: "2027", status: "pre_draft" }), []), mine: { 2: mine("RB0"), 5: mine("WR3"), 8: mine("TE3") } });
    expect(done.done).toBe(true);
    expect(done.state.rosters["3"].some((p) => p.id === "QB0")).toBe(true);
  });

  it("works for a Sleeper mock outside the league", () => {
    const d = draft({ league_id: null, slot_to_roster_id: null });
    const run = playRehearsal({ ...base(setup(), d, []), myTeam: "slot-2", mine: { 2: mine("RB0") } });
    expect(run.state.onClock?.teamId).toBe("slot-2");
    expect(run.state.onClock?.overall).toBe(5);
  });

  it("reports your rehearsal roster against the one you really drafted", () => {
    const b = base();
    const myPicks = { 2: { ...mine("QB0"), coachTopId: "QB0" }, 5: { ...mine("WR1"), coachTopId: "RB1", seconds: 40 }, 8: { ...mine("TE1"), timedOut: true, seconds: 60 } };
    // Pick 1 is real QB0, so QB0 isn't there at 2: choose RB0 instead.
    myPicks[2] = { ...mine("RB0"), coachTopId: "RB0" };
    const run = playRehearsal({ ...b, mine: myPicks });
    expect(run.done).toBe(true);
    const realState = buildLiveState({ setup: b.setup, draft: b.draft, picks: REAL, pool: b.pool, leagueIds: ["L1"] });
    const r = rehearsalReport({ run, realState, myTeam: "2", mine: myPicks, slots: SLOTS, replacement: b.setup.replacement, sims: 200, seed: "t" });
    expect(r.picks).toBe(3);
    expect(r.coachAsked).toBe(2);
    expect(r.followedCoach).toBe(1);
    expect(r.timedOut).toBe(1);
    expect(r.slowest).toBe(60);
    expect(r.realScore).not.toBeNull();
    expect(r.myTitlePct).not.toBeNull();
    expect(r.myRank).toBeGreaterThan(0);
  });
});
