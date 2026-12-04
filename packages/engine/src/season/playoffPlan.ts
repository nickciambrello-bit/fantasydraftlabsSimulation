// Late-season tools: planning waivers around the fantasy playoffs.
//
// 1. Playoff pickups: the same "points added to your best lineup" as the
//    Waivers page, counted over the playoff weeks only, so a player with soft
//    matchups in weeks 15-17 rises (Sleeper's future-week projections already
//    price in the opponent; docs/backtests/weekly-projections.md found matchup
//    adds nothing on top of them).
// 2. Handcuffs: the next running back on the depth chart behind each of your
//    starting RBs, and who (if anyone) has him.
// 3. Blocking: free agents your likely playoff opponents would start, weighted
//    by the chance you actually play that team in that round (from the season
//    simulation). A claim on him takes those points away from them.

import { bestProjectedLineup, type WeeklyPlayer } from "./matchup";
import type { PlayerRef, WeekRoster } from "./waivers";

function lineupTotal(players: PlayerRef[], projections: Map<string, number>, slots: readonly string[]): number {
  const weekly: WeeklyPlayer[] = players.map((p) => ({ id: p.id, position: p.position, projection: projections.get(p.id) ?? 0 }));
  return bestProjectedLineup(weekly, slots).reduce((sum, s) => sum + (s.player?.projection ?? 0), 0);
}

/** Points a player would add to a team's best lineup in one week (0 if he wouldn't start). */
export function pointsAddedInWeek(roster: PlayerRef[], candidate: PlayerRef, week: WeekRoster, slots: readonly string[]): number {
  if (roster.some((p) => p.id === candidate.id)) return 0;
  return Math.max(0, lineupTotal([...roster, candidate], week.projections, slots) - lineupTotal(roster, week.projections, slots));
}

export type PlayoffOpponent = {
  id: string;
  players: PlayerRef[];
  /** Chance (0-1) you play this team in each week, keyed by NFL week. */
  meetByWeek: Map<number, number>;
};

export type BlockValue = {
  player: PlayerRef;
  /** Expected points he'd add to opponents in games against you: sum over teams and weeks of P(meet) x points added. */
  expectedPointsDenied: number;
  /** Teams he helps most, with points he'd add to them over the playoff weeks if they played you. */
  helps: { teamId: string; pointsAdded: number; meetPct: number; expected: number }[];
};

/**
 * How much each free agent would help the teams you are likely to face in the
 * playoffs, in games against you. Only weeks where you could meet them count.
 */
export function rankBlocks(
  freeAgents: PlayerRef[],
  opponents: PlayoffOpponent[],
  weeks: WeekRoster[],
  slots: readonly string[],
  options: { limit?: number; minMeet?: number } = {}
): BlockValue[] {
  const minMeet = options.minMeet ?? 0.02;
  const live = opponents.filter((o) => [...o.meetByWeek.values()].some((p) => p >= minMeet));
  const out: BlockValue[] = [];
  for (const fa of freeAgents) {
    const helps: BlockValue["helps"] = [];
    let total = 0;
    for (const o of live) {
      let pts = 0, exp = 0, meet = 0;
      for (const w of weeks) {
        const p = o.meetByWeek.get(w.week) ?? 0;
        if (p < minMeet) continue;
        const add = pointsAddedInWeek(o.players, fa, w, slots);
        pts += add;
        exp += p * add;
        meet = Math.max(meet, p);
      }
      if (exp > 0.01) helps.push({ teamId: o.id, pointsAdded: pts, meetPct: meet * 100, expected: exp });
      total += exp;
    }
    if (total > 0.05) out.push({ player: fa, expectedPointsDenied: total, helps: helps.sort((a, b) => b.expected - a.expected) });
  }
  return out.sort((a, b) => b.expectedPointsDenied - a.expectedPointsDenied).slice(0, options.limit ?? 10);
}

export type DepthEntry = { id: string; team: string | null; position: string; depthOrder: number | null };

export type Handcuff = { starterId: string; backupId: string; depthOrder: number };

/**
 * The next one or two running backs behind each of your RBs on his NFL team's
 * depth chart (Sleeper's depth chart). Backups who are already yours are left out.
 */
export function findHandcuffs(myRbIds: string[], depth: DepthEntry[], ownedByMe: Set<string>, perStarter = 1): Handcuff[] {
  const byTeam = new Map<string, DepthEntry[]>();
  for (const d of depth) {
    if (d.position !== "RB" || !d.team || d.depthOrder === null) continue;
    byTeam.set(d.team, [...(byTeam.get(d.team) ?? []), d]);
  }
  const result: Handcuff[] = [];
  for (const id of myRbIds) {
    const me = depth.find((d) => d.id === id);
    if (!me?.team || me.depthOrder === null) continue;
    const behind = (byTeam.get(me.team) ?? [])
      .filter((d) => d.id !== id && (d.depthOrder ?? 99) > (me.depthOrder ?? 0))
      .sort((a, b) => (a.depthOrder ?? 99) - (b.depthOrder ?? 99))
      .slice(0, perStarter);
    for (const b of behind) if (!ownedByMe.has(b.id)) result.push({ starterId: id, backupId: b.id, depthOrder: b.depthOrder ?? 0 });
  }
  return result;
}

/**
 * Chance of meeting each team in each playoff week from the season sim's
 * per-round meeting odds (round r is played in playoffWeeks[r]).
 */
export function meetingsByWeek(meetFocusPct: number[] | undefined, playoffWeekNumbers: number[]): Map<number, number> {
  const m = new Map<number, number>();
  (meetFocusPct ?? []).forEach((pct, r) => {
    const w = playoffWeekNumbers[r];
    if (w !== undefined) m.set(w, pct / 100);
  });
  return m;
}
