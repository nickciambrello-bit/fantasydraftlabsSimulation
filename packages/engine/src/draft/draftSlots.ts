// Draft slot finder: which pick (1 to N) should you take if the lottery lets
// you choose? For every slot, run many full drafts in the league's exact setup
// (each team's likely keeper held off the board and using up his keeper-round
// pick, traded picks, opponents drafting with their real habits), try a few
// opening strategies, and report the starting lineup you usually end up with,
// its weekly points as a range, and the position to take at each of your picks.
//
// Every slot sees the same random draws (run i uses the same draft order for
// the other teams and the same opponent dice), so the gap between two slots
// comes from the slot, not from luck.

import { bestProjectedLineup, type WeeklyPlayer } from "../season/matchup";
import { SLOT_ELIGIBILITY } from "../season/simulateSeason";
import { PLAN_STRATEGIES, runStrategy, type PlanRun, type PlanSetup, type PlanStrategy } from "./draftPlan";
import type { RoomPlayer } from "./draftRoom";

/** Openings tried at every slot: best fit plus the RB/WR starts (early QB/TE and three-of-a-kind starts lagged in past seasons). */
export const SLOT_STRATEGY_IDS = ["best-fit", "rb-wr-rb", "rb-rb-wr", "rb-wr-wr", "wr-rb-rb", "wr-rb-wr", "wr-wr-rb"];

/**
 * How each slot really did in past seasons (docs/backtests/draft-slots.md): 12-team half-PPR drafts 2018-2025 (no 2022),
 * market and RB-heavy rooms, with and without keepers, rosters scored on the players' real weeks 1-14 (no waivers).
 * Points per season vs the average slot, and in how many of the 7 seasons the slot beat the average.
 * The same backtest found the simulation's slot ranking did NOT predict the real one (rank correlation about 0), and
 * the real gaps are mostly player luck, so this is shown as a reality check and never changes the ranking.
 */
export const SLOT_TRACK_RECORD: readonly { pts: number; seasonsAhead: number }[] = [
  { pts: -6.1, seasonsAhead: 2 }, { pts: -8.7, seasonsAhead: 0 }, { pts: -4.6, seasonsAhead: 3 }, { pts: -2.7, seasonsAhead: 3 },
  { pts: 1.4, seasonsAhead: 4 }, { pts: 2.2, seasonsAhead: 3 }, { pts: 1.1, seasonsAhead: 5 }, { pts: 2.3, seasonsAhead: 5 },
  { pts: 6.1, seasonsAhead: 6 }, { pts: 5.3, seasonsAhead: 6 }, { pts: 1.7, seasonsAhead: 4 }, { pts: 1.8, seasonsAhead: 4 },
];

/** Past-season record for a slot, mapped onto the 12-team table for other league sizes. */
export function slotTrackRecord(slot: number, teams = 12) {
  const i = Math.min(11, Math.max(0, Math.round(((slot - 0.5) / teams) * 12 - 0.5)));
  return { ...SLOT_TRACK_RECORD[i], seasons: 7 };
}

export type SlotLineupSpot = {
  slot: string;
  /** null = nobody worth starting; a waiver-level player fills the spot. */
  player: RoomPlayer | null;
  weekly: number;
  /** Round he was taken in this draft (keepers: their keeper round). */
  round: number | null;
  keeper: boolean;
};

export type SlotPickRow = {
  /** Which of your picks this is (1 = first non-keeper pick). */
  index: number;
  round: number;
  overall: number;
  /** Position taken here in the best opening's drafts, most common first. */
  positions: { position: string; share: number }[];
  /** Players you most often took here. */
  players: { player: RoomPlayer; share: number }[];
};

export type Range = { mean: number; low: number; high: number };

export type DraftSlotRun = {
  slot: number;
  /** Best opening at this slot, and every opening's starting-lineup average. */
  strategy: { id: string; label: string };
  strategies: { id: string; label: string; mean: number }[];
  /** The best opening's drafts. */
  runs: PlanRun[];
  /** Starting lineup points per week in each of those drafts (same order as runs). */
  starters: number[];
};

export type DraftSlotResult = {
  slot: number;
  /** Your chance of landing on this slot from the draft-order odds (null when unknown). */
  odds: number | null;
  strategy: { id: string; label: string };
  strategies: { id: string; label: string; mean: number }[];
  /** Starting lineup points per week: average and the 10th to 90th percentile of drafts. */
  starters: Range;
  /** How far behind the best slot, in starting points per week (90% interval of the average gap). */
  vsBest: Range;
  /** Within noise of the best slot (the gap's interval reaches 0). */
  tiedWithBest: boolean;
  /** Your roster's average rank among the league's teams (1 = best; starters plus a little bench credit). */
  finish: number;
  top3: number;
  /** Reality check from past seasons: points per season vs the average slot (display only). */
  past: { pts: number; seasonsAhead: number; seasons: number };
  /** The lineup from a typical draft at this slot (the one closest to the middle). */
  lineup: SlotLineupSpot[];
  picks: SlotPickRow[];
  /** Where your keeper lands from this slot. */
  keepers: { player: RoomPlayer; round: number; overall: number }[];
};

export type DraftSlotComparison = {
  slots: DraftSlotResult[];
  /** Slot numbers, best first. */
  ranked: number[];
  best: number;
  runs: number;
  /** Starting points per week if the lottery picks your slot for you, weighted by your odds (null without odds). */
  byOdds: number | null;
};

/** Setup with the user moved to `slot`: keeps Sleeper's real order for everyone else when it exists, else the other teams follow the odds. */
export function setupAtSlot(setup: PlanSetup, slot: number): PlanSetup {
  if (setup.realOrder) {
    const order = setup.realOrder.filter((t) => t !== setup.userTeam);
    order.splice(slot - 1, 0, setup.userTeam);
    return { ...setup, realOrder: order, userSlot: null };
  }
  return { ...setup, userSlot: slot };
}

function spotPositions(slot: string): readonly string[] {
  if (slot === "K" || slot === "DEF") return [slot];
  return SLOT_ELIGIBILITY[slot] ?? [];
}

/** Your best starting lineup from a roster; empty spots are filled at waiver (replacement) level. */
export function startingLineup(roster: readonly RoomPlayer[], slots: readonly string[], replacement: Record<string, number>, keepers: ReadonlySet<string> = new Set(), rounds: ReadonlyMap<string, number> = new Map()) {
  const byId = new Map(roster.map((p) => [p.id, p]));
  const players: WeeklyPlayer[] = roster.map((p) => ({ id: p.id, position: p.position ?? "?", projection: p.weekly }));
  const lineup = bestProjectedLineup(players, slots);
  const spots: SlotLineupSpot[] = lineup.map((s) => {
    const player = s.player ? byId.get(s.player.id) ?? null : null;
    const fill = Math.max(0, ...spotPositions(s.slot).map((pos) => replacement[pos] ?? 0));
    const usePlayer = player && player.weekly >= fill ? player : null;
    return {
      slot: s.slot,
      player: usePlayer,
      weekly: usePlayer ? usePlayer.weekly : fill,
      round: usePlayer ? rounds.get(usePlayer.id) ?? null : null,
      keeper: usePlayer ? keepers.has(usePlayer.id) : false,
    };
  });
  return { spots, total: spots.reduce((a, s) => a + s.weekly, 0) };
}

const mean = (xs: readonly number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const quantile = (sorted: readonly number[], q: number) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.max(0, Math.floor(q * (sorted.length - 1) + 0.5)))] : 0);

function runStarters(run: PlanRun, setup: PlanSetup) {
  return startingLineup(run.roster, setup.slots, setup.replacement).total;
}

/**
 * Simulates one slot: `runs` drafts for each opening in `strategies`, keeping the opening whose
 * starting lineup is best on average. Run i uses the same seed at every slot (common random numbers).
 */
export function simulateDraftSlot(setup: PlanSetup, slot: number, options: { runs?: number; seed?: string | number; strategies?: readonly PlanStrategy[] } = {}): DraftSlotRun {
  const runs = options.runs ?? 40;
  const strategies = options.strategies ?? PLAN_STRATEGIES.filter((s) => SLOT_STRATEGY_IDS.includes(s.id));
  const at = setupAtSlot(setup, slot);
  const tried = strategies.map((strategy) => {
    const r = runStrategy(at, strategy, runs, options.seed ?? "slots");
    const starters = r.map((run) => runStarters(run, at));
    return { strategy, runs: r, starters, mean: mean(starters) };
  });
  tried.sort((a, b) => b.mean - a.mean);
  const best = tried[0];
  return {
    slot,
    strategy: { id: best.strategy.id, label: best.strategy.label },
    strategies: tried.map((t) => ({ id: t.strategy.id, label: t.strategy.label, mean: t.mean })),
    runs: best.runs,
    starters: best.starters,
  };
}

function pickRows(runs: readonly PlanRun[]): SlotPickRow[] {
  const count = Math.max(0, ...runs.map((r) => r.picks.length));
  const rows: SlotPickRow[] = [];
  for (let k = 0; k < count; k++) {
    const here = runs.filter((r) => r.picks[k]);
    if (!here.length) continue;
    const pos = new Map<string, number>();
    const players = new Map<string, { player: RoomPlayer; n: number }>();
    for (const r of here) {
      const p = r.picks[k].player;
      pos.set(p.position ?? "?", (pos.get(p.position ?? "?") ?? 0) + 1);
      const e = players.get(p.id) ?? { player: p, n: 0 };
      e.n += 1;
      players.set(p.id, e);
    }
    rows.push({
      index: k + 1,
      round: here[0].picks[k].round,
      overall: Math.round(mean(here.map((r) => r.picks[k].overall))),
      positions: [...pos].map(([position, n]) => ({ position, share: n / here.length })).sort((a, b) => b.share - a.share),
      players: [...players.values()].sort((a, b) => b.n - a.n).slice(0, 3).map((e) => ({ player: e.player, share: e.n / here.length })),
    });
  }
  return rows;
}

/** Turns every slot's drafts into the comparison: ranked slots, lineup ranges, gaps to the best slot and the plan per pick. */
export function summarizeDraftSlots(setup: PlanSetup, slotRuns: readonly DraftSlotRun[]): DraftSlotComparison {
  const userIndex = setup.teams.indexOf(setup.userTeam);
  const odds = !setup.realOrder && userIndex >= 0 ? setup.slotOdds[userIndex] ?? null : null;
  const means = slotRuns.map((s) => mean(s.starters));
  const bestIdx = means.indexOf(Math.max(...means));
  const bestStarters = slotRuns[bestIdx]?.starters ?? [];
  const results: DraftSlotResult[] = slotRuns.map((s, i) => {
    const sorted = [...s.starters].sort((a, b) => a - b);
    // Paired gap to the best slot (same seeds), 90% interval of its average.
    const n = Math.min(s.starters.length, bestStarters.length);
    const diffs = Array.from({ length: n }, (_, j) => s.starters[j] - bestStarters[j]);
    const d = mean(diffs);
    const sd = n > 1 ? Math.sqrt(diffs.reduce((a, x) => a + (x - d) ** 2, 0) / (n - 1)) : 0;
    const half = (1.645 * sd) / Math.sqrt(Math.max(1, n));
    const vsBest = i === bestIdx ? { mean: 0, low: 0, high: 0 } : { mean: d, low: d - half, high: d + half };
    // Typical draft: the one whose starting lineup is closest to the median.
    const median = quantile(sorted, 0.5);
    const typical = s.runs.reduce((best, r, j) => (Math.abs(s.starters[j] - median) < Math.abs(s.starters[best] - median) ? j : best), 0);
    const run = s.runs[typical];
    const keeperIds = new Set(run?.keeperPicks.map((k) => k.player.id) ?? []);
    const roundOf = new Map<string, number>([...(run?.keeperPicks ?? []), ...(run?.picks ?? [])].map((p) => [p.player.id, p.round]));
    const at = setupAtSlot(setup, s.slot);
    const keeperSpots = new Map<string, { player: RoomPlayer; round: number; overalls: number[] }>();
    for (const r of s.runs)
      for (const k of r.keeperPicks) {
        const e = keeperSpots.get(k.player.id) ?? { player: k.player, round: k.round, overalls: [] };
        e.overalls.push(k.overall);
        keeperSpots.set(k.player.id, e);
      }
    return {
      slot: s.slot,
      odds: odds ? odds[s.slot - 1] ?? 0 : null,
      strategy: s.strategy,
      strategies: s.strategies,
      starters: { mean: means[i], low: quantile(sorted, 0.1), high: quantile(sorted, 0.9) },
      vsBest,
      tiedWithBest: i === bestIdx || vsBest.high >= 0,
      finish: mean(s.runs.map((r) => r.finish)),
      top3: s.runs.filter((r) => r.finish <= 3).length / Math.max(1, s.runs.length),
      past: slotTrackRecord(s.slot, setup.teams.length),
      lineup: run ? startingLineup(run.roster, at.slots, at.replacement, keeperIds, roundOf).spots : [],
      picks: pickRows(s.runs),
      keepers: [...keeperSpots.values()].map((k) => ({ player: k.player, round: k.round, overall: Math.round(mean(k.overalls)) })),
    };
  });
  const ranked = [...results].sort((a, b) => b.starters.mean - a.starters.mean).map((r) => r.slot);
  const byOdds = odds ? results.reduce((a, r) => a + (r.odds ?? 0) * r.starters.mean, 0) / Math.max(1e-9, results.reduce((a, r) => a + (r.odds ?? 0), 0)) : null;
  return { slots: results, ranked, best: ranked[0], runs: slotRuns[0]?.runs.length ?? 0, byOdds };
}

/** Every slot from 1 to the number of teams, in one call (the AI connector and tests; the web page runs slots one by one to show progress). */
export function compareDraftSlots(setup: PlanSetup, options: { runs?: number; seed?: string | number; strategies?: readonly PlanStrategy[] } = {}): DraftSlotComparison {
  const slotRuns = setup.teams.map((_, i) => simulateDraftSlot(setup, i + 1, options));
  return summarizeDraftSlots(setup, slotRuns);
}
