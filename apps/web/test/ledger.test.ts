import { afterEach, describe, expect, it, vi } from "vitest";
import { startSitAdvice, type WeeklyPlayer } from "@fantasy-labs/engine";
import { dailyKey, toRow, weeklyKey, type LedgerRow } from "@/lib/ledger/log";
import { startSitPredictions, waiverPredictions } from "@/lib/ledger/predictions";
import { summarizeLedger } from "@/lib/ledger/report";
import { scoreLedger } from "@/lib/ledger/score";

const base = { sleeperLeagueId: "L1", season: 2026, week: 12 };
const SLOTS = ["QB", "RB", "WR", "TE", "FLEX", "BN", "BN"];
const p = (id: string, position: string, projection: number): WeeklyPlayer => ({ id, position, projection });

describe("saving predictions", () => {
  it("builds one start/sit call plus a projection for each starter", () => {
    const roster = [p("q", "QB", 20), p("r", "RB", 14), p("w", "WR", 12), p("t", "TE", 8), p("r2", "RB", 9), p("w2", "WR", 7)];
    const advice = startSitAdvice(roster, SLOTS, [p("oq", "QB", 18), p("or", "RB", 12)], { sims: 500, seed: 1 });
    const preds = startSitPredictions(base, { rosterId: 5, label: "Number 1", opponentRosterId: 3, set: ["q", "r", "w", "t", "w2"] }, advice);
    expect(preds[0]).toMatchObject({ tool: "start_sit", subject: "5" });
    expect(preds[0].prob).toBeGreaterThan(0.5);
    expect((preds[0].details as { recommended: string[] }).recommended).toHaveLength(5);
    expect(preds.filter((x) => x.tool === "player_points")).toHaveLength(5);
  });

  it("saves FAAB bids next to each pickup and keys rows by day or by week", () => {
    const preds = waiverPredictions(base, 5, [
      { playerId: "a", name: "A", position: "WR", weekProjection: 9, netPoints: 12, bids: [{ confidence: 0.5, dollars: 4 }, { confidence: 0.75, dollars: 9 }] },
      { playerId: "b", name: "B", position: "RB", weekProjection: 7, netPoints: 6, bids: null },
    ]);
    expect(preds.map((x) => x.tool)).toEqual(["waiver_add", "faab_bid", "waiver_add"]);
    expect(preds[1].details).toMatchObject({ bids: { "50": 4, "75": 9 } });
    expect(dailyKey("u1", "web", preds[0], "2026-12-01")).toBe("web|u1|waiver_add|L1|2026|12|a|2026-12-01");
    expect(weeklyKey(preds[0])).toBe("schedule|waiver_add|L1|2026|12|a");
  });
});

// --- scoring, with Sleeper and Supabase faked

function fakeClient(rows: LedgerRow[]) {
  const saved: LedgerRow[] = [];
  const query: Record<string, unknown> = {};
  const chain = new Proxy(query, {
    get(_t, prop) {
      if (prop === "then") return (resolve: (v: unknown) => void) => resolve({ data: rows, error: null });
      return () => chain;
    },
  });
  return {
    saved,
    client: {
      from: () => ({
        select: () => chain,
        upsert: async (chunk: LedgerRow[]) => {
          saved.push(...chunk);
          return { error: null };
        },
      }),
    } as never,
  };
}

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });

function fakeSleeper(bracket: unknown[] = [], week = 13) {
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.includes("/state/nfl")) return json({ week, display_week: week, season: "2026", season_type: "regular", season_start_date: "2026-09-10" });
    if (url.includes("/matchups/12"))
      return json([
        { roster_id: 5, matchup_id: 1, starters: ["q", "r"], players: ["q", "r", "b"], points: 120, players_points: { q: 25, r: 15, b: 30 } },
        { roster_id: 3, matchup_id: 1, starters: ["x"], players: ["x"], points: 100, players_points: { x: 100 } },
      ]);
    if (url.includes("/stats/nfl/")) return json([{ player_id: "fa", stats: { rec: 4, rec_yd: 60 }, player: { position: "WR" } }]);
    if (url.includes("/transactions/12")) return json([{ type: "waiver", status: "complete", adds: { fa: 5 }, settings: { waiver_bid: 7 } }]);
    if (url.includes("/transactions/")) return json([]);
    if (url.includes("/winners_bracket")) return json(bracket);
    if (url.match(/\/league\/L1$/)) return json({ league_id: "L1", season: "2026", scoring_settings: { rec: 0.5, rec_yd: 0.1 }, settings: {}, roster_positions: [] });
    return new Response("not found", { status: 404 });
  });
}

const row = (over: Partial<LedgerRow>): LedgerRow => ({
  ...toRow(null, "schedule", { ...base, tool: "matchup", subject: "5" }, Math.random().toString()),
  id: Math.random().toString(),
  ...over,
});

describe("scoring the ledger", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("fills in results for a finished week", async () => {
    fakeSleeper();
    const rows = [
      row({ tool: "matchup", subject: "5", prob: 0.6 }),
      row({ tool: "start_sit", subject: "5", prob: 0.6, details: { recommended: ["q", "b"], set: ["q", "r"] } }),
      row({ tool: "player_points", subject: "q", expected: 20, details: { position: "QB" } }),
      row({ tool: "waiver_add", subject: "fa", expected: 8, source: "web", user_id: "u1" }),
      row({ tool: "faab_bid", subject: "fa", details: { bids: { "50": 5, "75": 10, "90": 15 } }, source: "web", user_id: "u1" }),
      row({ tool: "player_points", subject: "q", week: 14 }), // current week: not over yet
      row({ tool: "playoff_odds", subject: "5", prob: 0.7 }), // bracket not set yet
    ];
    const { client, saved } = fakeClient(rows);
    const result = await scoreLedger(client, { now: new Date("2026-12-09T12:00:00Z") });
    expect(result.scored).toBe(5);
    const bySubjectTool = (tool: string) => saved.find((r) => r.tool === tool)!;
    expect(bySubjectTool("matchup")).toMatchObject({ actual: 120, happened: true });
    expect(bySubjectTool("start_sit").outcome).toMatchObject({ recommendedPoints: 55, startedPoints: 40, followed: false });
    expect(bySubjectTool("player_points").actual).toBe(25);
    expect(bySubjectTool("waiver_add").actual).toBe(8); // 4 rec x 0.5 + 60 yds x 0.1, from the stats feed
    expect(bySubjectTool("faab_bid")).toMatchObject({ actual: 7, happened: true });
  });
});

describe("track record", () => {
  it("grades scored rows from the scheduled snapshot", () => {
    const scored = { scored_at: "2026-12-02" };
    const rows: LedgerRow[] = [
      row({ tool: "matchup", prob: 0.8, happened: true, ...scored }),
      row({ tool: "matchup", prob: 0.7, happened: false, ...scored }),
      row({ tool: "matchup", prob: 0.3, happened: false, ...scored }),
      row({ tool: "player_points", expected: 10, actual: 12, details: { position: "WR" }, ...scored }),
      row({ tool: "player_points", expected: 10, actual: 6, details: { position: "WR" }, ...scored }),
      row({ tool: "start_sit", details: { recommended: ["a", "b"], set: ["a", "c"] }, outcome: { recommendedPoints: 50, startedPoints: 45, followed: false }, happened: false, ...scored }),
      row({ tool: "matchup", prob: 0.9, source: "web", user_id: "u1", happened: true, ...scored }),
      row({ tool: "player_points", expected: 5 }),
    ];
    const t = summarizeLedger(rows);
    expect(t.matchups.calls).toBe(3);
    expect(t.matchups.favoriteRight).toBeCloseTo(2 / 3);
    expect(t.projections.find((r) => r.position === "WR")).toMatchObject({ n: 2, mae: 3, bias: -1 });
    expect(t.startSit).toMatchObject({ teamWeeks: 1, differed: 1, recommendedBetter: 1, avgGain: 5 });
    expect(t.yourCalls.total).toBe(1);
    expect(t.pending).toBe(1);
  });
});

describe("FAAB grading waits for the claims", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("doesn't grade a bid until the following week is over", async () => {
    fakeSleeper();
    const { client, saved } = fakeClient([row({ tool: "faab_bid", subject: "fa", details: { bids: { "75": 10 } } })]);
    await scoreLedger(client, { now: new Date("2026-12-02T12:00:00Z") });
    expect(saved).toHaveLength(0);
  });
});

describe("playoff odds grading waits for the playoffs", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("ignores a bracket Sleeper shows before the regular season ends", async () => {
    fakeSleeper([{ r: 1, m: 1, t1: 5, t2: 3, w: null, l: null }]);
    const rows = [row({ tool: "playoff_odds", subject: "5", prob: 0.7 })];
    const early = fakeClient(rows);
    await scoreLedger(early.client, { now: new Date("2026-12-09T12:00:00Z") }); // week 14
    expect(early.saved).toHaveLength(0);
    vi.unstubAllGlobals();
    fakeSleeper([{ r: 1, m: 1, t1: 5, t2: 3, w: null, l: null }], 15);
    const late = fakeClient(rows);
    await scoreLedger(late.client, { now: new Date("2026-12-16T12:00:00Z") }); // week 15
    expect(late.saved[0]).toMatchObject({ happened: true });
  });
});
