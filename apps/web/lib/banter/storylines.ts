// Monte's storyline picker: the few things worth talking about in the league
// right now, told with plain facts only (records, points scored, scores,
// streaks, bench points, who got whom in a trade). No odds, projections,
// grades or percentages: Nick's rule (2026-12-04) is that nobody trusts or
// cares about calculated numbers in trash talk.

import { headToHead, ordinal, recordOf, type HeadToHead, type PastGame, type SeasonLine, type TeamWeek } from "./stats";

export type StoryKind =
  | "fraud"
  | "cursed"
  | "bench"
  | "heater"
  | "freefall"
  | "name"
  | "trade"
  | "rivalry"
  | "toilet"
  | "lowscore"
  | "robbed"
  | "nevertrades"
  | "blowout";

export type Storyline = {
  kind: StoryKind;
  /** Short label for the card, e.g. "Fraud watch". */
  label: string;
  /** One punchy line. */
  headline: string;
  /** Two or three plain facts that back it up. */
  facts: string[];
  teams: string[];
  /** How good a story it is: higher goes first. */
  heat: number;
  /** It's about the week just played (not the season as a whole). */
  fresh?: boolean;
};

export type TradeLite = {
  season: number;
  week: number;
  sides: { team: string; players: { name: string; points: number }[]; picks: string[] }[];
};

export type StoryInput = {
  lines: Map<number, SeasonLine>;
  team: (rosterId: number) => string;
  /** The week just played (null before week 1). */
  week: TeamWeek[] | null;
  weekNumber: number | null;
  /** The week being played now: pairs of roster ids. */
  upcoming: [number, number][];
  upcomingWeek: number;
  ownerOf: (rosterId: number) => string;
  games: PastGame[];
  /** This season's and last season's trades, players' points for their new team since. */
  trades: TradeLite[];
  /** Roster ids that made a trade this season or last. */
  traders: Set<number>;
  /** Weeks the trades above are from: only trades at least this old count (gives players time to play). */
  tradeCutoff: { season: number; week: number };
  playoffTeams: number;
  playoffStart: number;
};

const r0 = (n: number) => Math.round(n);
const f1 = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const list = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`);

function ranks(lines: SeasonLine[], f: (x: SeasonLine) => number): Map<number, number> {
  const sorted = [...lines].sort((a, b) => f(b) - f(a));
  return new Map(sorted.map((x, i) => [x.rosterId, i + 1]));
}

/** Standings order: wins, then points (Sleeper's default). */
export function standings(lines: Map<number, SeasonLine>): SeasonLine[] {
  return [...lines.values()].sort((a, b) => b.wins + b.ties / 2 - (a.wins + a.ties / 2) || b.pointsFor - a.pointsFor);
}

const streakText = (s: number) => (s > 0 ? `${s}-game win streak` : s < 0 ? `${-s}-game losing streak` : "no streak at all");

/** Team names that promise something the season isn't delivering. */
export function nameIrony(name: string, line: SeasonLine, standingsRank: number, playoffTeams: number): string | null {
  const n = name.toLowerCase();
  const games = line.wins + line.losses + line.ties;
  if (games < 3) return null;
  const claimed = n.match(/(\d+)\s*(?:game)?\s*win\s*streak/);
  if (claimed) {
    const want = Number(claimed[1]);
    if (line.streak === want) return `"${name.trim()}" is on a ${want}-game win streak. First time all year the name has been accurate.`;
    if (line.streak < want) return `"${name.trim()}" is on a ${streakText(line.streak)}. ${line.streak > 0 ? "Close. Not quite." : "Not even close."}`;
    return null;
  }
  if (/win(ning)?\s*streak/.test(n) && line.streak < 0) return `"${name.trim()}" is on a ${streakText(line.streak)}.`;
  if (/los(ing|s)\s*streak/.test(n) && line.streak >= 2) return `"${name.trim()}" has won ${line.streak} straight. Somebody update the name.`;
  if (/(playoff|champ|dynasty|goat|undefeated|dominat|juggernaut)/.test(n) && standingsRank > playoffTeams)
    return `"${name.trim()}" is ${recordOf(line)} and sitting ${ordinal(standingsRank)}. Bold name.`;
  return null;
}

export function pickStorylines(x: StoryInput): Storyline[] {
  const all = [...x.lines.values()].filter((l) => l.wins + l.losses + l.ties > 0);
  if (!all.length) return [];
  const T = x.team;
  const n = all.length;
  const table = standings(x.lines).filter((l) => all.includes(l));
  const recRank = new Map(table.map((l, i) => [l.rosterId, i + 1]));
  const pfRank = ranks(all, (l) => l.pointsFor);
  const paLowRank = ranks(all, (l) => -l.pointsAgainst);
  const paHighRank = ranks(all, (l) => l.pointsAgainst);
  const out: Storyline[] = [];
  const half = Math.ceil(n / 2);

  // Fraud watch: near the top of the standings, not near the top in points.
  for (const l of all) {
    const rr = recRank.get(l.rosterId)!;
    const pr = pfRank.get(l.rosterId)!;
    if (rr <= 3 && (pr > half || pr - rr >= 3)) {
      const facts = [`${recordOf(l)}, ${ordinal(rr)} in the standings.`, `${ordinal(pr)} in points scored (${r0(l.pointsFor)}).`];
      const pa = paLowRank.get(l.rosterId)!;
      if (pa <= 3) facts.push(`Opponents have scored ${r0(l.pointsAgainst)} against them, the ${pa === 1 ? "fewest" : `${ordinal(pa)}-fewest`} in the league.`);
      if (l.streak >= 3) facts.push(`Won ${l.streak} straight anyway.`);
      const first = !out.some((o) => o.kind === "fraud");
      out.push({ kind: "fraud", label: "Fraud watch", headline: first ? `${T(l.rosterId)} might be the biggest fraud in the league.` : `${T(l.rosterId)} is in the fraud conversation too.`, facts, teams: [T(l.rosterId)], heat: 10 + (pr - rr) });
    }
  }
  // Cursed: top-3 in points, bottom half in the standings.
  for (const l of all) {
    const rr = recRank.get(l.rosterId)!;
    const pr = pfRank.get(l.rosterId)!;
    if (pr <= 3 && rr > half) {
      const pa = paHighRank.get(l.rosterId)!;
      const facts = [`${recordOf(l)} with the ${pr === 1 ? "most" : `${ordinal(pr)}-most`} points in the league (${r0(l.pointsFor)}).`];
      if (pa <= 3) facts.push(`Opponents have hung ${r0(l.pointsAgainst)} on them, the ${pa === 1 ? "most" : `${ordinal(pa)}-most`} in the league.`);
      out.push({ kind: "cursed", label: "Cursed", headline: `${T(l.rosterId)} keeps scoring and keeps losing.`, facts, teams: [T(l.rosterId)], heat: 7 + (rr - pr) / 2 });
    }
  }
  // Can't set a lineup: most bench points left this season.
  const bench = [...all].sort((a, b) => b.benchLeft - a.benchLeft)[0];
  if (bench && bench.benchLeft >= 50) {
    const games = bench.wins + bench.losses + bench.ties;
    const facts = [`${r0(bench.benchLeft)} points left on the bench this season, the most in the league. That's ${r0(bench.benchLeft / Math.max(1, games))} a week.`];
    const wk = x.week?.find((t) => t.rosterId === bench.rosterId);
    if (wk && wk.opponentPoints !== null && wk.points < wk.opponentPoints && wk.optimal > wk.opponentPoints)
      facts.push(`This week: lost by ${f1(wk.opponentPoints - wk.points)} with ${f1(wk.optimal - wk.points)} points sitting on the bench.`);
    out.push({ kind: "bench", label: "Can't set a lineup", headline: `${T(bench.rosterId)} has a great team. It's just on the bench.`, facts, teams: [T(bench.rosterId)], heat: 8 + (facts.length > 1 ? 3 : 0), fresh: facts.length > 1 });
  }
  // Streaks (a fraud's streak is already in its story).
  const frauds = new Set(out.filter((o) => o.kind === "fraud").flatMap((o) => o.teams));
  for (const l of all) {
    if (l.streak >= 4 && !frauds.has(T(l.rosterId)))
      out.push({ kind: "heater", label: "On a heater", headline: `${T(l.rosterId)} has won ${l.streak} straight.`, facts: [`${recordOf(l)}, ${r0(l.pointsFor)} points.`], teams: [T(l.rosterId)], heat: 4 + l.streak / 2, fresh: true });
    if (l.streak <= -4)
      out.push({
        kind: "freefall",
        label: "Free fall",
        headline: `${T(l.rosterId)} has lost ${-l.streak} in a row.`,
        facts: [`${recordOf(l)}.${l.best ? ` Last time they felt good: ${f1(l.best.points)} in week ${l.best.week}.` : ""}`],
        teams: [T(l.rosterId)],
        heat: 5 - l.streak / 2,
        fresh: true,
      });
  }
  // Team names writing checks the team can't cash.
  for (const l of all) {
    const line = nameIrony(T(l.rosterId), l, recRank.get(l.rosterId)!, x.playoffTeams);
    if (line) out.push({ kind: "name", label: "Name check", headline: line, facts: [`${recordOf(l)}, ${r0(l.pointsFor)} points.`], teams: [T(l.rosterId)], heat: 9 });
  }
  // Trade autopsies: player-for-player deals where one side's haul has outscored the other's by a lot.
  const settled = x.trades.filter((t) => t.season < x.tradeCutoff.season || (t.season === x.tradeCutoff.season && t.week <= x.tradeCutoff.week));
  const autopsies = settled
    .filter((t) => t.sides.length === 2 && t.sides.every((s) => s.players.length > 0))
    .map((t) => {
      const pts = t.sides.map((s) => s.players.reduce((a, p) => a + p.points, 0));
      const win = pts[0] >= pts[1] ? 0 : 1;
      return { t, pts, win, gap: Math.abs(pts[0] - pts[1]) };
    })
    .filter((a) => a.gap >= 60)
    .sort((a, b) => b.gap - a.gap)
    .slice(0, 2);
  for (const a of autopsies) {
    const w = a.t.sides[a.win];
    const l = a.t.sides[1 - a.win];
    const got = (s: TradeLite["sides"][number]) => {
      const items = [...s.players.map((p) => p.name), ...s.picks];
      return items.length > 3 ? `${items.slice(0, 3).join(", ")} and ${items.length - 3} more` : list(items);
    };
    const best = [...w.players].sort((p, q) => q.points - p.points)[0];
    out.push({
      kind: "trade",
      label: "Trade autopsy",
      headline: `${l.team} would like a word with the trade deadline.`,
      facts: [
        `${a.t.season === x.tradeCutoff.season ? "W" : `${a.t.season}, w`}eek ${a.t.week}: ${l.team} sent ${got(w)} to ${w.team} for ${got(l)}.`,
        `Since then, ${w.team} got ${r0(a.pts[a.win])} points out of the deal${best && w.players.length > 1 ? ` (${best.name} ${r0(best.points)})` : ""}. ${l.team} got ${r0(a.pts[1 - a.win])}.`,
      ],
      teams: [l.team, w.team],
      heat: 8 + Math.min(4, a.gap / 60),
    });
  }
  // Never trades.
  if (x.traders.size >= 3) {
    const shy = all.filter((l) => !x.traders.has(l.rosterId));
    if (shy.length && shy.length <= 3)
      out.push({
        kind: "nevertrades",
        label: "Trade-shy",
        headline: `${list(shy.map((l) => T(l.rosterId)))} ${shy.length === 1 ? "hasn't" : "haven't"} made a single trade this season or last.`,
        facts: [`The rest of the league has made trades. The button works.`],
        teams: shy.map((l) => T(l.rosterId)),
        heat: 5,
      });
  }
  // Lowest score of the season.
  const low = [...all].filter((l) => l.worst).sort((a, b) => a.worst!.points - b.worst!.points)[0];
  if (low?.worst)
    out.push({ kind: "lowscore", label: "Rock bottom", headline: `Lowest score of the season: ${T(low.rosterId)}, ${f1(low.worst.points)} in week ${low.worst.week}.`, facts: [], teams: [T(low.rosterId)], heat: 4 + (low.worst.week === x.weekNumber ? 4 : 0), fresh: low.worst.week === x.weekNumber });
  // This week: robbed, blowout.
  if (x.week?.length) {
    const byPts = [...x.week].sort((a, b) => b.points - a.points);
    const robbed = byPts.find((t) => t.opponentPoints !== null && t.points < t.opponentPoints);
    const rank = robbed ? byPts.indexOf(robbed) + 1 : 99;
    if (robbed && rank <= 3)
      out.push({
        kind: "robbed",
        label: "Robbed",
        headline: `${T(robbed.rosterId)} scored ${f1(robbed.points)}, ${ordinal(rank)}-most this week, and lost.`,
        facts: [`${T(robbed.opponent!)} put up ${f1(robbed.opponentPoints!)} on them.`],
        teams: [T(robbed.rosterId), T(robbed.opponent!)],
        heat: 5 + (4 - rank),
        fresh: true,
      });
    const blow = [...x.week].filter((t) => t.opponentPoints !== null && t.points > t.opponentPoints).sort((a, b) => b.points - b.opponentPoints! - (a.points - a.opponentPoints!))[0];
    if (blow && blow.points - blow.opponentPoints! >= 40)
      out.push({
        kind: "blowout",
        label: "Crime scene",
        headline: `${T(blow.rosterId)} beat ${T(blow.opponent!)} by ${f1(blow.points - blow.opponentPoints!)}.`,
        facts: [`Final: ${f1(blow.points)} to ${f1(blow.opponentPoints!)}.`],
        teams: [T(blow.opponent!), T(blow.rosterId)],
        heat: 4 + (blow.points - blow.opponentPoints!) / 25,
        fresh: true,
      });
  }
  // Toilet bowl: the bottom of the standings late in the year.
  const bottom = table.slice(-3);
  if (x.weekNumber && x.weekNumber >= 8 && bottom.length === 3)
    out.push({
      kind: "toilet",
      label: "Toilet bowl",
      headline: `The race for last: ${list(bottom.map((l) => `${T(l.rosterId)} (${recordOf(l)})`))}.`,
      facts: bottom.map((l) => `${T(l.rosterId)}: ${r0(l.pointsFor)} points, ${streakText(l.streak)}.`),
      teams: bottom.map((l) => T(l.rosterId)),
      heat: 3 + (x.weekNumber >= x.playoffStart - 3 ? 3 : 0),
    });

  // One story per team for the name check and a streak is plenty.
  const named = new Set(out.filter((o) => o.kind === "name").flatMap((o) => o.teams));
  return out.filter((o) => !(o.kind === "heater" && named.has(o.teams[0]))).sort((a, b) => b.heat - a.heat);
}

/**
 * The card of the week: one standout story for the group chat. Stories about
 * the week just played get a boost so it changes week to week, and last
 * week's pick (same kind, same team) is skipped.
 */
export function cardOfTheWeek(stories: Storyline[], previous: Storyline | null = null): Storyline | null {
  const same = (a: Storyline, b: Storyline) => a.kind === b.kind && a.teams[0] === b.teams[0];
  const pool = stories.filter((s) => !previous || !same(s, previous));
  return [...pool].sort((a, b) => b.heat + (b.fresh ? 3 : 0) - (a.heat + (a.fresh ? 3 : 0)))[0] ?? null;
}

export type Rivalry = {
  week: number;
  a: { rosterId: number; team: string; record: string; pointsFor: number; streak: number };
  b: { rosterId: number; team: string; record: string; pointsFor: number; streak: number };
  h2h: HeadToHead;
  lines: string[];
};

/** Every matchup this week with its history, the juiciest first. */
export function rivalries(x: StoryInput): Rivalry[] {
  return x.upcoming
    .map(([a, b]) => {
      const la = x.lines.get(a);
      const lb = x.lines.get(b);
      const h = headToHead(x.games, x.ownerOf(a), x.ownerOf(b));
      const A = x.team(a);
      const B = x.team(b);
      const lines: string[] = [];
      if (h.games === 0) lines.push(`First time ${A} and ${B} have ever met.`);
      else if (h.aWins === h.bWins) lines.push(`All square all-time, ${h.aWins}-${h.bWins}${h.ties ? `-${h.ties}` : ""}.`);
      else {
        const [lead, trail, w, l] = h.aWins > h.bWins ? [A, B, h.aWins, h.bWins] : [B, A, h.bWins, h.aWins];
        lines.push(`${lead} owns ${trail}: ${w}-${l}${h.ties ? `-${h.ties}` : ""} all-time.`);
      }
      if (h.last) {
        const won = h.last.aPoints > h.last.bPoints ? A : B;
        lines.push(`Last meeting: ${won} won ${f1(Math.max(h.last.aPoints, h.last.bPoints))}-${f1(Math.min(h.last.aPoints, h.last.bPoints))} (${h.last.season} week ${h.last.week}).`);
      }
      if (h.biggest && h.games > 1 && h.biggest !== h.last) {
        const won = h.biggest.aPoints > h.biggest.bPoints ? A : B;
        lines.push(`Worst beating in the series: ${won} by ${f1(Math.abs(h.biggest.aPoints - h.biggest.bPoints))} in ${h.biggest.season}.`);
      }
      const side = (rid: number, l?: SeasonLine) => ({ rosterId: rid, team: x.team(rid), record: l ? recordOf(l) : "0-0", pointsFor: r0(l?.pointsFor ?? 0), streak: l?.streak ?? 0 });
      const score = h.games * 2 + Math.max(0, 6 - Math.abs((la?.wins ?? 0) - (lb?.wins ?? 0))) * 2 + (la?.wins ?? 0) + (lb?.wins ?? 0) + Math.abs(h.aWins - h.bWins);
      return { r: { week: x.upcomingWeek, a: side(a, la), b: side(b, lb), h2h: h, lines }, score };
    })
    .sort((p, q) => q.score - p.score)
    .map((p) => p.r);
}

/** Roast lines for one team, from plain facts only, hottest first. */
export function roastTeam(rosterId: number, stories: Storyline[], x: StoryInput): string[] {
  const name = x.team(rosterId);
  const l = x.lines.get(rosterId);
  if (!l) return [];
  const out: string[] = [];
  const roastable = new Set<StoryKind>(["fraud", "cursed", "bench", "freefall", "name", "trade", "lowscore", "blowout"]);
  for (const s of stories) if (s.teams[0] === name && roastable.has(s.kind)) out.push([s.headline, ...s.facts].join(" "));
  if (x.traders.size >= 3 && !x.traders.has(rosterId)) out.push(`${name} hasn't made a single trade this season or last. The button works, we checked.`);
  const all = [...x.lines.values()].filter((y) => y.wins + y.losses + y.ties > 0);
  const pf = ranks(all, (y) => y.pointsFor).get(rosterId) ?? 0;
  const benchRank = ranks(all, (y) => y.benchLeft).get(rosterId) ?? 0;
  if (pf >= all.length - 2 && !out.some((t) => t.includes("points scored")))
    out.push(`${name} is ${ordinal(pf)} out of ${all.length} in points scored (${r0(l.pointsFor)}). It's not bad luck, it's the roster.`);
  if (benchRank > 1 && benchRank <= 3) out.push(`${name} has left ${r0(l.benchLeft)} points on the bench this season, ${ordinal(benchRank)}-most in the league.`);
  if (l.streak <= -2 && l.streak > -4) out.push(`${name} has lost ${-l.streak} straight.`);
  if (l.worst && !stories.some((s) => s.kind === "lowscore" && s.teams[0] === name)) out.push(`Season low: ${f1(l.worst.points)} in week ${l.worst.week}.`);
  const count = (who: string) => x.trades.filter((t) => t.sides.some((s) => s.team === who)).length;
  const most = Math.max(0, ...[...x.lines.keys()].map((r) => count(x.team(r))));
  if (most >= 4 && count(name) === most) out.push(`${name} has made ${most} trades since last season, the most in the league. Can't sit still.`);
  const rr = standings(x.lines).findIndex((y) => y.rosterId === rosterId) + 1;
  if (rr >= x.lines.size - 2 && !out.some((t) => t.includes(recordOf(l)))) out.push(`${name} is ${recordOf(l)}, ${ordinal(rr)} out of ${x.lines.size}.`);
  return [...new Set(out)].slice(0, 4);
}
