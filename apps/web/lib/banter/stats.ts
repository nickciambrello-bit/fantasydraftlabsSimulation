// Trash-talk building blocks from what actually happened in the league:
// weekly results, season lines (record, points, streaks, bench points) and
// head-to-head history. Pure functions (no fetching) so they can be tested.

import { bestProjectedLineup } from "@fantasy-labs/engine";
import type { SleeperMatchup } from "../sleeperSeason";

export type StarterLine = { id: string; points: number };

/** One team's week, from Sleeper's matchups. */
export type TeamWeek = {
  week: number;
  rosterId: number;
  points: number;
  opponent: number | null;
  opponentPoints: number | null;
  /** Best possible lineup from the team's own roster that week, with the points they actually scored. */
  optimal: number;
  starters: StarterLine[];
};

const r1 = (n: number) => Math.round(n * 10) / 10;

/** Results of one week. Teams without a score are left out (bye / not played yet). */
export function teamWeeks(week: number, matchups: SleeperMatchup[], slots: readonly string[], positionOf: (id: string) => string): TeamWeek[] {
  const out: TeamWeek[] = [];
  for (const m of matchups) {
    if (m.points === null || m.points === undefined) continue;
    const opp = m.matchup_id ? matchups.find((x) => x.matchup_id === m.matchup_id && x.roster_id !== m.roster_id) : undefined;
    const pts = m.players_points ?? {};
    const pool = (m.players ?? []).map((id) => ({ id, position: positionOf(id), projection: pts[id] ?? 0 }));
    const optimal = bestProjectedLineup(pool, slots).reduce((s, x) => s + (x.player?.projection ?? 0), 0);
    const starters = (m.starters ?? []).filter((id) => id && id !== "0").map((id) => ({ id, points: pts[id] ?? 0 }));
    out.push({
      week,
      rosterId: m.roster_id,
      points: m.points,
      opponent: opp?.roster_id ?? null,
      opponentPoints: opp?.points ?? null,
      optimal: Math.max(m.points, optimal),
      starters,
    });
  }
  return out;
}

/** A week counts once every team in it has points on the board. */
export function weekPlayed(matchups: SleeperMatchup[]): boolean {
  return matchups.length > 0 && matchups.filter((m) => m.matchup_id).every((m) => (m.points ?? 0) > 0);
}

export type SeasonLine = {
  rosterId: number;
  wins: number;
  losses: number;
  ties: number;
  pointsFor: number;
  pointsAgainst: number;
  /** +3 = won the last 3, -2 = lost the last 2. */
  streak: number;
  /** Record if the team had played every other team every week. */
  allPlayWins: number;
  allPlayGames: number;
  /** Wins minus the wins its scores would earn on average: + lucky, - unlucky. */
  luck: number;
  benchLeft: number;
  best: { week: number; points: number } | null;
  worst: { week: number; points: number } | null;
  /** Points scored in the last 3 weeks played. */
  last3: number;
};

/** Season lines from every played week (regular season only). */
export function seasonLines(weeks: TeamWeek[][]): Map<number, SeasonLine> {
  const out = new Map<number, SeasonLine>();
  const get = (rid: number) => {
    if (!out.has(rid))
      out.set(rid, { rosterId: rid, wins: 0, losses: 0, ties: 0, pointsFor: 0, pointsAgainst: 0, streak: 0, allPlayWins: 0, allPlayGames: 0, luck: 0, benchLeft: 0, best: null, worst: null, last3: 0 });
    return out.get(rid)!;
  };
  const recent = weeks.filter((w) => w.length > 0).slice(-3);
  for (const rows of weeks) {
    for (const t of rows) {
      const s = get(t.rosterId);
      s.pointsFor += t.points;
      s.benchLeft += t.optimal - t.points;
      if (!s.best || t.points > s.best.points) s.best = { week: t.week, points: t.points };
      if (!s.worst || t.points < s.worst.points) s.worst = { week: t.week, points: t.points };
      if (recent.includes(rows)) s.last3 += t.points;
      for (const o of rows) {
        if (o === t) continue;
        s.allPlayGames += 1;
        if (t.points > o.points) s.allPlayWins += 1;
        else if (t.points === o.points) s.allPlayWins += 0.5;
      }
      if (t.opponentPoints === null) continue;
      s.pointsAgainst += t.opponentPoints;
      const res = t.points > t.opponentPoints ? 1 : t.points < t.opponentPoints ? -1 : 0;
      if (res > 0) s.wins += 1;
      else if (res < 0) s.losses += 1;
      else s.ties += 1;
      s.streak = res === 0 ? 0 : Math.sign(s.streak) === res ? s.streak + res : res;
    }
  }
  for (const s of out.values()) {
    const games = s.wins + s.losses + s.ties;
    s.luck = r1(s.wins + s.ties / 2 - (s.allPlayGames ? (s.allPlayWins / s.allPlayGames) * games : 0));
    s.pointsFor = r1(s.pointsFor);
    s.pointsAgainst = r1(s.pointsAgainst);
    s.benchLeft = r1(s.benchLeft);
    s.last3 = r1(s.last3);
  }
  return out;
}

export const recordOf = (s: Pick<SeasonLine, "wins" | "losses" | "ties">) => `${s.wins}-${s.losses}${s.ties ? `-${s.ties}` : ""}`;

/** One finished game between two managers (owners, so it follows them across seasons). */
export type PastGame = { season: number; week: number; a: string; b: string; aPoints: number; bPoints: number };

export type HeadToHead = { aWins: number; bWins: number; ties: number; games: number; biggest: PastGame | null; last: PastGame | null };

/** All-time record between two managers, from a's side. */
export function headToHead(games: PastGame[], a: string, b: string): HeadToHead {
  let aWins = 0;
  let bWins = 0;
  let ties = 0;
  let biggest: PastGame | null = null;
  let last: PastGame | null = null;
  const mine = games
    .filter((g) => (g.a === a && g.b === b) || (g.a === b && g.b === a))
    .map((g) => (g.a === a ? g : { ...g, a: g.b, b: g.a, aPoints: g.bPoints, bPoints: g.aPoints }))
    .sort((x, y) => x.season - y.season || x.week - y.week);
  for (const g of mine) {
    if (g.aPoints > g.bPoints) aWins += 1;
    else if (g.aPoints < g.bPoints) bWins += 1;
    else ties += 1;
    if (!biggest || Math.abs(g.aPoints - g.bPoints) > Math.abs(biggest.aPoints - biggest.bPoints)) biggest = g;
    last = g;
  }
  return { aWins, bWins, ties, games: mine.length, biggest, last };
}

export function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
