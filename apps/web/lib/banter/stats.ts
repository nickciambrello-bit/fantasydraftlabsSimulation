// Trash-talk material from what actually happened in the league: weekly
// awards, streaks, luck, bench blunders, head-to-head history and roast lines.
// Only real results and the app's existing odds go in here; nothing in this
// file predicts anything. Pure functions (no fetching) so they can be tested.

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
const fmt = (n: number) => r1(n).toFixed(1);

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

export type Award = {
  key: "top" | "low" | "blowout" | "close" | "robbed" | "stole" | "bench" | "mvp" | "dud";
  title: string;
  rosterId: number;
  team: string;
  /** Short stat for the card, e.g. "164.2 pts". */
  stat: string;
  /** One sentence for the caption. */
  line: string;
};

export type Names = { team: (rosterId: number) => string; player: (id: string) => { name: string; position: string } };

/** The week's awards, in the order they read best on a card. */
export function weeklyAwards(weekRows: TeamWeek[], names: Names): Award[] {
  if (weekRows.length === 0) return [];
  const T = names.team;
  const awards: Award[] = [];
  const byPts = [...weekRows].sort((a, b) => b.points - a.points);
  const median = byPts[Math.floor((byPts.length - 1) / 2)].points;
  const top = byPts[0];
  const low = byPts[byPts.length - 1];
  awards.push({ key: "top", title: "Top dog", rosterId: top.rosterId, team: T(top.rosterId), stat: `${fmt(top.points)} pts`, line: `${T(top.rosterId)} dropped ${fmt(top.points)}, most in the league.` });

  const games = weekRows.filter((t) => t.opponent !== null && t.opponentPoints !== null && t.points > t.opponentPoints);
  const margin = (t: TeamWeek) => t.points - (t.opponentPoints ?? 0);
  if (games.length) {
    const blow = [...games].sort((a, b) => margin(b) - margin(a))[0];
    awards.push({
      key: "blowout",
      title: "Beatdown",
      rosterId: blow.rosterId,
      team: T(blow.rosterId),
      stat: `won by ${fmt(margin(blow))}`,
      line: `${T(blow.rosterId)} beat ${T(blow.opponent!)} by ${fmt(margin(blow))}. Not close.`,
    });
    const close = [...games].sort((a, b) => margin(a) - margin(b))[0];
    if (close !== blow)
      awards.push({
        key: "close",
        title: "Photo finish",
        rosterId: close.rosterId,
        team: T(close.rosterId),
        stat: `won by ${fmt(margin(close))}`,
        line: `${T(close.rosterId)} survived ${T(close.opponent!)} by ${fmt(margin(close))}.`,
      });
  }
  const losers = weekRows.filter((t) => t.opponentPoints !== null && t.points < t.opponentPoints);
  const robbed = [...losers].sort((a, b) => b.points - a.points)[0];
  if (robbed && robbed.points > median) {
    const rank = byPts.indexOf(robbed) + 1;
    awards.push({
      key: "robbed",
      title: "Robbed",
      rosterId: robbed.rosterId,
      team: T(robbed.rosterId),
      stat: `${fmt(robbed.points)} in a loss`,
      line: `${T(robbed.rosterId)} put up ${fmt(robbed.points)} (${ordinal(rank)} best this week) and still lost to ${T(robbed.opponent!)}.`,
    });
  }
  const stole = [...games].sort((a, b) => a.points - b.points)[0];
  if (stole && stole.points < median) {
    awards.push({
      key: "stole",
      title: "Stole one",
      rosterId: stole.rosterId,
      team: T(stole.rosterId),
      stat: `won with ${fmt(stole.points)}`,
      line: `${T(stole.rosterId)} won with just ${fmt(stole.points)}. ${T(stole.opponent!)} should be embarrassed.`,
    });
  }
  const bench = [...weekRows].sort((a, b) => b.optimal - b.points - (a.optimal - a.points))[0];
  const left = bench.optimal - bench.points;
  if (left >= 10) {
    const wouldWin = bench.opponentPoints !== null && bench.points < bench.opponentPoints && bench.optimal > bench.opponentPoints;
    awards.push({
      key: "bench",
      title: "Bench blunder",
      rosterId: bench.rosterId,
      team: T(bench.rosterId),
      stat: `${fmt(left)} left on bench`,
      line: wouldWin
        ? `${T(bench.rosterId)} left ${fmt(left)} points on the bench and lost a game the right lineup would have won.`
        : `${T(bench.rosterId)} left ${fmt(left)} points on the bench.`,
    });
  }
  awards.push({ key: "low", title: "Basement", rosterId: low.rosterId, team: T(low.rosterId), stat: `${fmt(low.points)} pts`, line: `${T(low.rosterId)} managed ${fmt(low.points)}, fewest in the league.` });

  const starters = weekRows.flatMap((t) => t.starters.map((s) => ({ ...s, rosterId: t.rosterId, ...names.player(s.id) })));
  const mvp = [...starters].sort((a, b) => b.points - a.points)[0];
  if (mvp)
    awards.push({
      key: "mvp",
      title: "Player of the week",
      rosterId: mvp.rosterId,
      team: T(mvp.rosterId),
      stat: `${mvp.name}, ${fmt(mvp.points)}`,
      line: `${mvp.name} put up ${fmt(mvp.points)} for ${T(mvp.rosterId)}.`,
    });
  const dud = starters.filter((s) => ["QB", "RB", "WR", "TE"].includes(s.position)).sort((a, b) => a.points - b.points)[0];
  if (dud)
    awards.push({
      key: "dud",
      title: "Dud of the week",
      rosterId: dud.rosterId,
      team: T(dud.rosterId),
      stat: `${dud.name}, ${fmt(dud.points)}`,
      line: `${T(dud.rosterId)} started ${dud.name}. He gave them ${fmt(dud.points)}.`,
    });
  return awards;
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

export function describeHeadToHead(h: HeadToHead, aName: string, bName: string): string {
  if (h.games === 0) return `First time ${aName} and ${bName} have met.`;
  if (h.aWins === h.bWins) return `All square all-time, ${h.aWins}-${h.bWins}${h.ties ? `-${h.ties}` : ""}.`;
  const [lead, trail, w, l] = h.aWins > h.bWins ? [aName, bName, h.aWins, h.bWins] : [bName, aName, h.bWins, h.aWins];
  return `${lead} leads ${trail} ${w}-${l}${h.ties ? `-${h.ties}` : ""} all-time.`;
}

/** How many weeks the last-3 total covers (fewer early in the season). */
function recentGames(all: SeasonLine[]): number {
  return Math.min(3, Math.max(0, ...all.map((x) => x.wins + x.losses + x.ties)));
}

export function ordinal(n: number): string {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}

export type OddsMove = { now: number; before: number | null };

export type PowerRow = {
  rank: number;
  rosterId: number;
  team: string;
  record: string;
  pointsFor: number;
  /** Title odds %, from the app's own simulation (null when there are none this week). */
  titlePct: number | null;
  playoffPct: number | null;
  /** Title-odds change since last week, in points (null if no earlier snapshot). */
  titleMove: number | null;
  /** Places moved since last week's ranking (+ = up). */
  rankMove: number | null;
};

/**
 * Power rankings: by title odds when the app has them (the same numbers as
 * the Title odds pages), otherwise by record then points. Movement compares
 * with last week's odds.
 */
export function powerRankings(
  lines: Map<number, SeasonLine>,
  team: (rosterId: number) => string,
  title?: Map<number, OddsMove>,
  playoff?: Map<number, OddsMove>
): PowerRow[] {
  const rows = [...lines.values()];
  const hasOdds = !!title && title.size > 0;
  const byRecord = (a: SeasonLine, b: SeasonLine) => b.wins + b.ties / 2 - (a.wins + a.ties / 2) || b.pointsFor - a.pointsFor;
  const now = [...rows].sort((a, b) => (hasOdds ? (title!.get(b.rosterId)?.now ?? 0) - (title!.get(a.rosterId)?.now ?? 0) : 0) || byRecord(a, b));
  const hadBefore = hasOdds && [...title!.values()].some((o) => o.before !== null);
  const before = hadBefore ? [...rows].sort((a, b) => (title!.get(b.rosterId)?.before ?? 0) - (title!.get(a.rosterId)?.before ?? 0) || byRecord(a, b)) : null;
  return now.map((s, i) => {
    const t = title?.get(s.rosterId);
    return {
      rank: i + 1,
      rosterId: s.rosterId,
      team: team(s.rosterId),
      record: recordOf(s),
      pointsFor: s.pointsFor,
      titlePct: t ? r1(t.now) : null,
      playoffPct: playoff?.get(s.rosterId) ? r1(playoff.get(s.rosterId)!.now) : null,
      titleMove: t && t.before !== null ? r1(t.now - t.before) : null,
      rankMove: before ? before.findIndex((x) => x.rosterId === s.rosterId) - i : null,
    };
  });
}

export type GradedTradeLite = { season: number; week: number; sides: { rosterId: number; team: string; grade: string | null; share: number; got: string[] }[] };

export type RoastLine = { text: string; heat: number };

/**
 * Roast material for one team, hottest first: things that happened to it
 * (bench points, streaks, luck, lopsided trades, long odds). Kept to fantasy
 * football, never personal.
 */
export function roastLines(
  rosterId: number,
  lines: Map<number, SeasonLine>,
  team: (rosterId: number) => string,
  opts: { titlePct?: number | null; titleMove?: number | null; trades?: GradedTradeLite[]; awards?: Award[] } = {}
): RoastLine[] {
  const s = lines.get(rosterId);
  if (!s) return [];
  const all = [...lines.values()];
  const name = team(rosterId);
  const rankBy = (f: (x: SeasonLine) => number) => [...all].sort((a, b) => f(b) - f(a)).findIndex((x) => x.rosterId === rosterId) + 1;
  const out: RoastLine[] = [];

  const benchRank = rankBy((x) => x.benchLeft);
  if (benchRank <= 3 && s.benchLeft >= 40)
    out.push({
      text: `${name} has left ${Math.round(s.benchLeft)} points on the bench this season, ${benchRank === 1 ? "the most in the league" : `${ordinal(benchRank)} most in the league`}. The right lineup was right there.`,
      heat: benchRank === 1 ? 9 : 6,
    });
  if (s.streak <= -3) out.push({ text: `${name} has lost ${-s.streak} straight. Someone check on them.`, heat: 6 + Math.min(3, -s.streak - 3) });
  if (s.streak >= 3) out.push({ text: `${name} has won ${s.streak} straight. Enjoy it while it lasts.`, heat: 4 });
  const games = s.wins + s.losses + s.ties;
  const fair = s.allPlayGames ? Math.round((s.allPlayWins / s.allPlayGames) * games) : 0;
  if (s.luck >= 1.5)
    out.push({ text: `${name} is ${recordOf(s)} but has scored like a ${fair}-${games - fair} team. About ${Math.round(s.luck)} of those wins are pure schedule luck.`, heat: 8 });
  if (s.luck <= -1.5)
    out.push({ text: `${name} is ${recordOf(s)} but has scored like a better team. The schedule has cost them about ${Math.round(-s.luck)} wins. Tough break, still counts.`, heat: 5 });
  const paRank = rankBy((x) => x.pointsAgainst);
  if (paRank === 1) out.push({ text: `Nobody has had more points put up against them than ${name} (${Math.round(s.pointsAgainst)}).`, heat: 3 });
  const pfRank = rankBy((x) => -x.pointsFor);
  if (pfRank === 1) out.push({ text: `${name} has scored the fewest points in the league (${Math.round(s.pointsFor)}). It's not the schedule.`, heat: 8 });
  const lowAll = [...all].filter((x) => x.worst).sort((a, b) => a.worst!.points - b.worst!.points)[0];
  if (lowAll?.rosterId === rosterId && s.worst)
    out.push({ text: `${name} owns the lowest score of the season: ${fmt(s.worst.points)} in week ${s.worst.week}.`, heat: 7 });
  // One trade line at most: the worst one this team made (or its best heist).
  const mine = (opts.trades ?? []).flatMap((t) => {
    const side = t.sides.find((x) => x.rosterId === rosterId);
    const other = t.sides.find((x) => x.rosterId !== rosterId);
    return side && other && side.grade && t.sides.length === 2 ? [{ t, side, other }] : [];
  });
  const worst = [...mine].sort((a, b) => a.side.share - b.side.share)[0];
  const heist = [...mine].sort((a, b) => b.side.share - a.side.share)[0];
  if (worst && (worst.side.grade === "F" || worst.side.grade === "D"))
    out.push({
      text: `Trade grade: ${worst.side.grade}. ${name} sent ${worst.other.team} ${worst.other.got.slice(0, 2).join(" and ") || "the goods"} in week ${worst.t.week} and has ${Math.round(worst.side.share)}% of the value to show for it.`,
      heat: worst.side.grade === "F" ? 9 : 6,
    });
  else if (heist && heist.side.grade === "A")
    out.push({ text: `${name} fleeced ${heist.other.team} in week ${heist.t.week}: ${Math.round(heist.side.share)}% of the value so far.`, heat: 4 });
  const pfLow = rankBy((x) => -x.pointsFor);
  if (pfLow >= 2 && pfLow <= 3) out.push({ text: `${name} has the ${ordinal(pfLow)}-fewest points in the league (${Math.round(s.pointsFor)}).`, heat: 5 });
  const coldRank = rankBy((x) => -x.last3);
  if (coldRank <= 3 && recentGames(all) >= 3)
    out.push({ text: `${name} has scored ${Math.round(s.last3)} over the last 3 weeks, ${coldRank === 1 ? "the least in the league" : `${ordinal(coldRank)}-least in the league`}. Ice cold.`, heat: coldRank === 1 ? 6 : 4 });
  if (s.worst && lowAll?.rosterId !== rosterId) out.push({ text: `Season low for ${name}: ${fmt(s.worst.points)} in week ${s.worst.week}.`, heat: 2 });
  if (opts.titlePct !== null && opts.titlePct !== undefined && opts.titlePct < 1 && s.wins + s.losses > 0)
    out.push({ text: `${name}'s title odds: ${opts.titlePct < 0.1 ? "under 0.1" : r1(opts.titlePct)}%. Start working on the keeper plan.`, heat: 7 });
  if (opts.titleMove !== null && opts.titleMove !== undefined && opts.titleMove <= -5)
    out.push({ text: `${name}'s title odds fell ${Math.round(-opts.titleMove)} points this week.`, heat: 6 });
  for (const a of opts.awards ?? [])
    if (a.rosterId === rosterId && ["low", "bench", "dud", "stole"].includes(a.key)) out.push({ text: `This week: ${a.line}`, heat: a.key === "stole" ? 3 : 6 });
  return out.sort((a, b) => b.heat - a.heat);
}
