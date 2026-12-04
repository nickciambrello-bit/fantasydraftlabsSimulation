// Simulation-built draft plans, like the original app's Draft Plan: run many
// full drafts in the league's exact setup for each opening strategy, find the
// strategy that leaves you with the best roster, then turn its drafts into a
// round-by-round plan (who you usually end up with, who is likely still there
// at each of your picks, and when to change course).

import { createRng, type Rng } from "../rng";
import { buildOutlook, drawSeason, positionRanks, type AnalogLibrary, type PlayerOutlook, type SkillPosition } from "../projections/outlook";
import type { ScoringSettings } from "../projections/scoring";
import { bestProjectedLineup, type WeeklyPlayer } from "../season/matchup";
import type { ManagerProfile } from "./mockDraftEngine";
import { bestFitPick, opponentPick, rosterScore, sampleDraftOrder, snakePicks, type RoomPick, type RoomPlayer } from "./draftRoom";

/**
 * Scoring rehearsed drafts on simulated seasons instead of one projection.
 * Each player's season is drawn (busts, injuries, byes and breakouts included)
 * and every team plays its best lineup each week. Draws are keyed by the run
 * and the player, so in run i a player has the same season whichever strategy
 * drafted him: strategy differences are decisions, not luck.
 */
export type PlanSeasonSim = {
  /** Regular-season weeks to score. */
  weeks: number;
  /** One season of weekly points for a player (NaN = didn't play); null = his projection every week. */
  draw: (player: RoomPlayer, rng: Rng) => ArrayLike<number> | null;
};

/** Season draws from the analog library: each player's outlook keyed on his position rank on the board, scaled to his projection. */
export function analogSeasonSim(
  players: readonly RoomPlayer[],
  library: AnalogLibrary,
  scoring: ScoringSettings,
  options: { weeks?: number; excludeSeason?: number } = {}
): PlanSeasonSim {
  const ranks = positionRanks([...players].sort((a, b) => a.rank - b.rank));
  const cache = new Map<string, PlayerOutlook | null>();
  const outlook = (p: RoomPlayer) => {
    if (!cache.has(p.id)) {
      const pos = p.position as SkillPosition;
      cache.set(
        p.id,
        ["QB", "RB", "WR", "TE"].includes(pos) && p.weekly > 0
          ? buildOutlook({ id: p.id, position: pos, positionRank: ranks.get(p) ?? 999, projectedPerGame: p.weekly }, library, scoring, {
              excludeSeason: options.excludeSeason,
            })
          : null
      );
    }
    return cache.get(p.id) ?? null;
  };
  return { weeks: options.weeks ?? 14, draw: (p, rng) => { const o = outlook(p); return o ? drawSeason(o, rng) : null; } };
}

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
  /** Score each rehearsed draft on simulated seasons (see PlanSeasonSim). Without it, rosters are scored on projections. */
  season?: PlanSeasonSim;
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

/**
 * How each strategy really did in past seasons (docs/backtests/draft-rehearsal.md): fresh 10-team half-PPR drafts
 * 2018-2025 (no 2022), rosters scored on the players' real weeks 1-14, no waivers. Points per season vs
 * "best fit every pick", for picks 1-5 and 6-10, and how many of the 7 seasons it came out ahead.
 * Shown next to this year's simulation as a reality check; it does not change the ranking (a single season
 * is mostly luck, and choosing by this record was not reliably better: +8 pts, 95% CI -2 to +18).
 */
export const STRATEGY_TRACK_RECORD: Record<string, { early: number; late: number; seasonsAhead: number; seasons: number }> = {
  "best-fit": { early: 0, late: 0, seasonsAhead: 0, seasons: 7 },
  "rb-rb-wr": { early: 10.6, late: 3.3, seasonsAhead: 6, seasons: 7 },
  "rb-wr-rb": { early: 11.9, late: 7.8, seasonsAhead: 7, seasons: 7 },
  "rb-wr-wr": { early: 18.7, late: 13, seasonsAhead: 5, seasons: 7 },
  "wr-rb-rb": { early: -3.2, late: 2.2, seasonsAhead: 3, seasons: 7 },
  "wr-rb-wr": { early: 6.4, late: 8.6, seasonsAhead: 5, seasons: 7 },
  "wr-wr-rb": { early: 7.2, late: 8.8, seasonsAhead: 4, seasons: 7 },
  "rb-rb-rb": { early: 14.3, late: 9.4, seasonsAhead: 5, seasons: 7 },
  "wr-wr-wr": { early: -4.9, late: -2.6, seasonsAhead: 3, seasons: 7 },
  "early-te": { early: 1.2, late: -0.3, seasonsAhead: 3, seasons: 7 },
  "early-qb": { early: -3.1, late: -5.7, seasonsAhead: 2, seasons: 7 },
};

/** Past-season points per season vs best fit, for a first-round pick slot (null slot = average of early and late). */
export function strategyTrackRecord(id: string, slot: number | null, teams = 10) {
  const t = STRATEGY_TRACK_RECORD[id];
  if (!t) return null;
  const pts = slot == null ? (t.early + t.late) / 2 : slot <= teams / 2 ? t.early : t.late;
  return { pts, seasonsAhead: t.seasonsAhead, seasons: t.seasons };
}

type UserPick = { round: number; overall: number; player: RoomPlayer };
export type PlanRun = {
  score: number;
  finish: number;
  picks: UserPick[];
  available: Set<string>[];
  /** Your finished roster, keepers included. */
  roster: RoomPlayer[];
  /** Where your keepers landed on the board. */
  keeperPicks: UserPick[];
};
type Run = PlanRun;

/** Season points per week for every team: best lineup each week from drawn seasons (empty spots = replacement level). */
export function simulatedSeasonScores(rosters: Record<string, readonly RoomPlayer[]>, setup: Pick<PlanSetup, "slots" | "replacement">, sim: PlanSeasonSim, runKey: string) {
  const seasons = new Map<string, ArrayLike<number> | null>();
  const seasonOf = (p: RoomPlayer) => {
    if (!seasons.has(p.id)) seasons.set(p.id, sim.draw(p, createRng(`${runKey}|season|${p.id}`)));
    return seasons.get(p.id)!;
  };
  const fillers: WeeklyPlayer[] = setup.slots.flatMap((slot, i) => {
    const pos = slot === "SUPER_FLEX" ? "QB" : slot.includes("FLEX") ? "WR" : slot;
    return setup.replacement[pos] !== undefined ? [{ id: `~repl${i}`, position: pos, projection: setup.replacement[pos] }] : [];
  });
  const out: Record<string, number> = {};
  for (const [team, roster] of Object.entries(rosters)) {
    const lines = roster.map((p) => ({ p, s: seasonOf(p) }));
    let total = 0;
    for (let w = 0; w < sim.weeks; w++) {
      const players: WeeklyPlayer[] = lines.map(({ p, s }) => {
        const v = s ? s[w % s.length] : p.weekly;
        return { id: p.id, position: p.position ?? "?", projection: Number.isNaN(v) ? 0 : v };
      });
      for (const s of bestProjectedLineup([...players, ...fillers], setup.slots)) total += s.player?.projection ?? 0;
    }
    out[team] = total / sim.weeks;
  }
  return out;
}

function runDraft(setup: PlanSetup, strategy: PlanStrategy, rng: Rng, runKey: string): Run {
  const { picks } = buildBoard(setup, rng);
  const available = [...setup.players];
  const rosters: Record<string, RoomPlayer[]> = Object.fromEntries(setup.teams.map((t) => [t, []]));
  for (const p of picks) if (p.keeper) (rosters[p.teamId] ??= []).push(p.keeper);
  const keeperPicks: UserPick[] = picks.filter((p) => p.keeper && p.teamId === setup.userTeam).map((p) => ({ round: p.round, overall: p.overall, player: p.keeper! }));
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
  let scores: number[];
  let mine: number;
  if (setup.season) {
    const all = simulatedSeasonScores(rosters, setup, setup.season, runKey);
    scores = setup.teams.map((t) => all[t] ?? 0);
    mine = all[setup.userTeam] ?? 0;
  } else {
    scores = setup.teams.map((t) => rosterScore(rosters[t] ?? [], setup.slots, setup.replacement));
    mine = rosterScore(rosters[setup.userTeam] ?? [], setup.slots, setup.replacement);
  }
  return {
    score: mine,
    finish: 1 + scores.filter((s) => s > mine + 1e-9).length,
    picks: userPicks,
    available: snapshots,
    roster: rosters[setup.userTeam] ?? [],
    keeperPicks,
  };
}

/** Runs `runs` full drafts with one strategy. Run i uses the same draft order and opponent draws for every strategy. */
export function runStrategy(setup: PlanSetup, strategy: PlanStrategy, runs: number, seed: number | string = "plan"): Run[] {
  return Array.from({ length: runs }, (_, i) => runDraft(setup, strategy, createRng(`${seed}|${i}`), `${seed}|${i}`));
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
