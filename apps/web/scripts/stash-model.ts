// Stash (upside) score for backup running backs on waivers. RESEARCH ONLY:
// it failed its backtest (docs/backtests/stash-score.md), so the app doesn't use it.
//
// A backup RB projects to almost nothing while the starter ahead of him
// plays, so the normal pickup ranking (points added to your lineup) gives him
// ~0. His real value is the chance the starter sits out a game times what he
// then adds to your lineup. For each remaining week:
//
//   value = chance starter sits x points added if he does
//         + (1 - chance)        x points added if he doesn't
//
// minus what the player you'd drop is worth. The chance of the starter sitting
// comes from earlier NFL seasons (research/stash/build.py), by how many weeks
// ahead and the starter's injury status now. When he sits, the backup scored on average about
// `pointsRatio` x the starter's projection.

import { bestProjectedLineup, dropCosts, type DropCost, type PlayerRef, type WeekRoster, type WeeklyPlayer } from "@fantasy-labs/engine";

export type StarterState = "healthy" | "listed" | "missed";

export type StashOdds = {
  /** Chance the starter sits out, by his state now and weeks ahead (0 = this week). */
  open: Record<StarterState, number[]>;
  /** Backup's points when the starter sits, as a share of the starter's projection. */
  pointsRatio: number;
};

/** Sleeper injury status -> starter state. Questionable = listed; anything that usually means sitting = missed. */
export function starterState(injuryStatus: string | null | undefined): StarterState {
  if (!injuryStatus) return "healthy";
  const s = injuryStatus.toLowerCase();
  if (s.startsWith("q")) return "listed";
  return "missed"; // Doubtful, Out, IR, PUP, Suspended, NA...
}

export type StashCandidate = {
  player: PlayerRef;
  /** The RB ahead of him on his NFL team's depth chart (null: not a backup, no upside counted). */
  starterId: string | null;
  starterState: StarterState;
  /** The starter's normal projection (his latest healthy one), used when this week's is 0 because he's out. */
  starterBase?: number;
};

export type StashAdvice = {
  player: PlayerRef;
  starterId: string | null;
  starterState: StarterState;
  /** Chance the starter sits out at least one of the remaining weeks. */
  chanceAnyWeek: number;
  /** Projection per week if the starter sits (what the backup would score). */
  ifStarterSits: number;
  /** Expected starting-lineup points added over the remaining weeks. */
  expectedPoints: number;
  byWeek: { week: number; chance: number; addedIfSits: number; addedIfNot: number }[];
  drop: DropCost | null;
  /** expectedPoints minus what the dropped player was worth. */
  netPoints: number;
};

function lineupTotal(players: PlayerRef[], proj: (id: string) => number, slots: readonly string[]): number {
  const weekly: WeeklyPlayer[] = players.map((p) => ({ id: p.id, position: p.position, projection: proj(p.id) }));
  return bestProjectedLineup(weekly, slots).reduce((sum, s) => sum + (s.player?.projection ?? 0), 0);
}

/** Expected lineup value of one backup, week by week. */
export function stashValue(
  roster: PlayerRef[],
  c: StashCandidate,
  weeks: WeekRoster[],
  slots: readonly string[],
  odds: StashOdds
): Omit<StashAdvice, "drop" | "netPoints"> {
  const curve = c.starterId ? odds.open[c.starterState] ?? odds.open.healthy : [0];
  let notSitAll = 1;
  let ifSits = 0;
  const byWeek = weeks.map((w, j) => {
    const chance = curve[Math.min(j, curve.length - 1)] ?? 0;
    notSitAll *= 1 - chance;
    const starterProj = c.starterId ? w.projections.get(c.starterId) ?? 0 : 0;
    const base = Math.max(starterProj, c.starterBase ?? 0);
    const own = w.projections.get(c.player.id) ?? 0;
    const sits = Math.max(own, odds.pointsRatio * base);
    if (j === 0) ifSits = sits;
    const normal = (id: string) => w.projections.get(id) ?? 0;
    // If the starter sits, he scores 0 for whoever has him (maybe you).
    const sat = (id: string) => (id === c.starterId ? 0 : id === c.player.id ? sits : normal(id));
    const withHim = [...roster, c.player];
    const addedIfNot = Math.max(0, lineupTotal(withHim, normal, slots) - lineupTotal(roster, normal, slots));
    const addedIfSits = Math.max(0, lineupTotal(withHim, sat, slots) - lineupTotal(roster, sat, slots));
    return { week: w.week, chance, addedIfSits, addedIfNot };
  });
  return {
    player: c.player,
    starterId: c.starterId,
    starterState: c.starterState,
    chanceAnyWeek: 1 - notSitAll,
    ifStarterSits: ifSits,
    expectedPoints: byWeek.reduce((s, b) => s + b.chance * b.addedIfSits + (1 - b.chance) * b.addedIfNot, 0),
    byWeek,
  };
}

/**
 * Ranks backup running backs on waivers by expected points added (starter
 * sitting or not), after the cheapest drop. Everyone is kept, best first.
 */
export function rankStash(
  roster: PlayerRef[],
  candidates: StashCandidate[],
  weeks: WeekRoster[],
  slots: readonly string[],
  options: { rosterFull: boolean; limit?: number; odds: StashOdds }
): StashAdvice[] {
  const out: StashAdvice[] = candidates.map((c) => {
    const v = stashValue(roster, c, weeks, slots, options.odds);
    const drop = options.rosterFull ? dropCosts([...roster, c.player], weeks, slots).find((d) => d.player.id !== c.player.id) ?? null : null;
    return { ...v, drop, netPoints: Math.max(0, v.expectedPoints - (drop?.pointsLost ?? 0)) };
  });
  return out
    .sort((a, b) => b.netPoints - a.netPoints || b.expectedPoints - a.expectedPoints || b.chanceAnyWeek - a.chanceAnyWeek)
    .slice(0, options.limit ?? 20);
}

/** Free-agent backups: the RB right behind each starter on his team's depth chart. */
export function backupRbs(
  depth: { id: string; team: string | null; position: string; depthOrder: number | null; injuryStatus?: string | null }[],
  available: Set<string>
): { backupId: string; starterId: string; starterStatus: string | null }[] {
  const byTeam = new Map<string, typeof depth>();
  for (const d of depth) {
    if (d.position !== "RB" || !d.team || d.depthOrder === null) continue;
    byTeam.set(d.team, [...(byTeam.get(d.team) ?? []), d]);
  }
  const out: { backupId: string; starterId: string; starterStatus: string | null }[] = [];
  for (const rows of byTeam.values()) {
    const [starter, backup] = [...rows].sort((a, b) => (a.depthOrder ?? 99) - (b.depthOrder ?? 99));
    if (starter && backup && available.has(backup.id)) out.push({ backupId: backup.id, starterId: starter.id, starterStatus: starter.injuryStatus ?? null });
  }
  return out;
}
