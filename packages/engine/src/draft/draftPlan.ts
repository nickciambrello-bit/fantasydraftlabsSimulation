// Simulation-built draft plans, like the original app's Draft Plan: run many
// full drafts in the league's exact setup for each opening strategy, find the
// strategy that leaves you with the best roster, then turn its drafts into a
// round-by-round plan (who you usually end up with, who is likely still there
// at each of your picks, and when to change course).

import { createRng, type Rng } from "../rng";
import type { ManagerProfile } from "./mockDraftEngine";
import { bestFitPick, opponentPick, rosterScore, sampleDraftOrder, snakePicks, type RoomPick, type RoomPlayer } from "./draftRoom";

export type BoardPick = RoomPick & { original: string; keeper?: RoomPlayer };
export type PlannedKeeper = { teamId: string; round: number; player: RoomPlayer };

/**
 * Puts each keeper on his team's pick in his keeper round (its own original
 * pick when it still has it, else another pick it owns that round, else its
 * next pick). Mutates and returns the board.
 */
export function placeKeepers(board: BoardPick[], keepers: readonly PlannedKeeper[]): BoardPick[] {
  for (const k of keepers) {
    const slot =
      board.find((p) => p.round === k.round && p.teamId === k.teamId && p.original === k.teamId && !p.keeper) ??
      board.find((p) => p.round === k.round && p.teamId === k.teamId && !p.keeper) ??
      board.find((p) => p.round > k.round && p.teamId === k.teamId && !p.keeper);
    if (slot) slot.keeper = k.player;
  }
  return board;
}

export type PlanSetup = {
  players: readonly RoomPlayer[];
  keepers: readonly PlannedKeeper[];
  /** Team ids; `slotOdds` rows follow this order. */
  teams: readonly string[];
  slotOdds: readonly (readonly number[])[];
  realOrder: readonly string[] | null;
  pickOwners: Record<string, string>;
  profiles: Record<string, ManagerProfile | null>;
  slots: readonly string[];
  rounds: number;
  replacement: Record<string, number>;
  userTeam: string;
  /** Fix the user's draft slot (1-based); null lets it vary with the Royal Rumble odds. */
  userSlot: number | null;
};

/** Board for one simulated draft: a draft order (from the odds unless fixed), traded picks and keepers. */
export function buildBoard(setup: PlanSetup, rng: Rng): { order: string[]; picks: BoardPick[] } {
  let order: string[];
  if (setup.realOrder) order = [...setup.realOrder];
  else {
    order = sampleDraftOrder(setup.slotOdds, rng).map((i) => setup.teams[i]);
    if (setup.userSlot) {
      order = order.filter((t) => t !== setup.userTeam);
      order.splice(setup.userSlot - 1, 0, setup.userTeam);
    }
  }
  const picks: BoardPick[] = snakePicks(order, setup.rounds, (round, original) => setup.pickOwners[`${round}-${original}`] ?? original);
  return { order, picks: placeKeepers(picks, setup.keepers) };
}

export type PlanStrategy = {
  id: string;
  label: string;
  /** Position to take with each of your first picks (keepers don't count); null = best fit. */
  targets: (string | null)[];
};

export const PLAN_STRATEGIES: PlanStrategy[] = [
  { id: "best-fit", label: "Best fit every pick", targets: [] },
  ...["RB-RB-WR", "RB-WR-RB", "RB-WR-WR", "WR-RB-RB", "WR-RB-WR", "WR-WR-RB", "RB-RB-RB", "WR-WR-WR"].map((s) => ({
    id: s.toLowerCase(),
    label: `${s} start`,
    targets: s.split("-"),
  })),
  { id: "early-te", label: "Elite TE by round 3", targets: [null, null, "TE"] },
  { id: "early-qb", label: "QB by round 3", targets: [null, null, "QB"] },
];

type UserPick = { round: number; overall: number; player: RoomPlayer };
type Run = { score: number; finish: number; picks: UserPick[]; available: Set<string>[] };

function runDraft(setup: PlanSetup, strategy: PlanStrategy, rng: Rng): Run {
  const { picks } = buildBoard(setup, rng);
  const available = [...setup.players];
  const rosters: Record<string, RoomPlayer[]> = Object.fromEntries(setup.teams.map((t) => [t, []]));
  for (const p of picks) if (p.keeper) (rosters[p.teamId] ??= []).push(p.keeper);
  const userPicks: UserPick[] = [];
  const snapshots: Set<string>[] = [];
  for (const pick of picks) {
    if (pick.keeper || !available.length) continue;
    const roster = (rosters[pick.teamId] ??= []);
    let chosen: RoomPlayer;
    if (pick.teamId === setup.userTeam) {
      snapshots.push(new Set(available.slice(0, 120).map((p) => p.id)));
      const target = strategy.targets[userPicks.length] ?? null;
      const pool = target ? available.filter((p) => p.position === target) : available;
      chosen = bestFitPick(pool.length ? pool : available, roster, setup.slots, setup.replacement, pick.round, setup.rounds);
      userPicks.push({ round: pick.round, overall: pick.overall, player: chosen });
    } else {
      chosen = opponentPick(available, roster, setup.profiles[pick.teamId] ?? null, pick.round, setup.rounds, rng);
    }
    roster.push(chosen);
    available.splice(available.indexOf(chosen), 1);
  }
  const scores = setup.teams.map((t) => rosterScore(rosters[t] ?? [], setup.slots, setup.replacement));
  const mine = rosterScore(rosters[setup.userTeam] ?? [], setup.slots, setup.replacement);
  return { score: mine, finish: 1 + scores.filter((s) => s > mine + 1e-9).length, picks: userPicks, available: snapshots };
}

/** Runs `runs` full drafts with one strategy. Run i uses the same draft order and opponent draws for every strategy. */
export function runStrategy(setup: PlanSetup, strategy: PlanStrategy, runs: number, seed: number | string = "plan"): Run[] {
  return Array.from({ length: runs }, (_, i) => runDraft(setup, strategy, createRng(`${seed}|${i}`)));
}

export type StrategySummary = { id: string; label: string; mean: number; downside: number; finish: number; top3: number };

export type PlanPickRow = {
  /** Which of your picks this is (1 = first non-keeper pick). */
  index: number;
  round: number;
  /** Your usual overall pick number here. */
  overall: number;
  /** Positions taken here in the best strategy's drafts, most common first. */
  positions: { position: string; share: number }[];
  /** Players you most often ended up taking here. */
  targets: { player: RoomPlayer; share: number; available: number }[];
  /** Good players likely still on the board here (chance each is there). */
  likelyThere: { player: RoomPlayer; available: number }[];
  pivot: string;
};

export type DraftPlanResult = {
  strategies: StrategySummary[];
  best: StrategySummary;
  rows: PlanPickRow[];
  runs: number;
};

function summarize(id: string, label: string, runs: Run[]): StrategySummary {
  const scores = runs.map((r) => r.score).sort((a, b) => a - b);
  const mean = scores.reduce((a, b) => a + b, 0) / Math.max(1, scores.length);
  return {
    id,
    label,
    mean,
    downside: scores[Math.floor(scores.length * 0.1)] ?? mean,
    finish: runs.reduce((a, r) => a + r.finish, 0) / Math.max(1, runs.length),
    top3: runs.filter((r) => r.finish <= 3).length / Math.max(1, runs.length),
  };
}

/** Turns every strategy's drafts into a ranked list and a round-by-round plan for the best one. */
export function summarizeDraftPlan(setup: PlanSetup, results: { strategy: PlanStrategy; runs: Run[] }[]): DraftPlanResult {
  const strategies = results.map((r) => summarize(r.strategy.id, r.strategy.label, r.runs)).sort((a, b) => b.mean - a.mean);
  const best = strategies[0];
  const runs = results.find((r) => r.strategy.id === best.id)!.runs;
  const byId = new Map(setup.players.map((p) => [p.id, p]));
  const pickCount = Math.max(0, ...runs.map((r) => r.picks.length));

  const rows: PlanPickRow[] = [];
  for (let k = 0; k < pickCount; k++) {
    const here = runs.filter((r) => r.picks[k]);
    if (!here.length) continue;
    const total = here.length;
    const posCount = new Map<string, number>();
    const playerCount = new Map<string, number>();
    const availCount = new Map<string, number>();
    for (const r of here) {
      const p = r.picks[k].player;
      posCount.set(p.position ?? "?", (posCount.get(p.position ?? "?") ?? 0) + 1);
      playerCount.set(p.id, (playerCount.get(p.id) ?? 0) + 1);
      for (const id of r.available[k] ?? []) availCount.set(id, (availCount.get(id) ?? 0) + 1);
    }
    const positions = [...posCount].map(([position, c]) => ({ position, share: c / total })).sort((a, b) => b.share - a.share);
    const targets = [...playerCount]
      .map(([id, c]) => ({ player: byId.get(id)!, share: c / total, available: (availCount.get(id) ?? 0) / total }))
      .filter((t) => t.player)
      .sort((a, b) => b.share - a.share)
      .slice(0, 3);
    const targetIds = new Set(targets.map((t) => t.player.id));
    const likelyThere = [...availCount]
      .map(([id, c]) => ({ player: byId.get(id)!, available: c / total }))
      .filter((x) => x.player && x.available >= 0.25 && !targetIds.has(x.player.id) && !["K", "DEF"].includes(x.player.position ?? ""))
      .sort((a, b) => a.player.rank - b.player.rank)
      .slice(0, 6);
    const primary = positions[0]?.position ?? "best available";
    const fallback = positions.find((p) => p.position !== primary)?.position;
    const names = targets.map((t) => t.player.name);
    const pivot = names.length
      ? `If ${names.length === 1 ? `${names[0]} is gone` : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]} are all gone`}, take the best ${fallback ?? primary} left.`
      : "Take the best fit on the board.";
    const overall = Math.round(here.reduce((a, r) => a + r.picks[k].overall, 0) / total);
    rows.push({ index: k + 1, round: here[0].picks[k].round, overall, positions, targets, likelyThere, pivot });
  }
  return { strategies, best, rows, runs: runs.length };
}
