// Loads everything the Trash talk page and the league_storylines Claude tool
// need: the week's results, the season so far, head-to-head history from past
// seasons, the app's own title/playoff/matchup odds from the daily snapshot
// (no new predictions are made here), graded trades, and ready-to-share cards.

import type { SupabaseClient } from "@supabase/supabase-js";
import { buildManagerNameLookup, fetchLeagueSeasonChain, fetchSleeperLeague, fetchSleeperRosters, fetchSleeperUsers, type SleeperRoster } from "../sleeper";
import { currentWeek, fetchMatchups, fetchNflState, type SleeperMatchup } from "../sleeperSeason";
import { fetchPlayerNames } from "../players";
import { loadTradeHistory, type HistoryTradeRow } from "../tradeHistory";
import { makeCard, type ShareCard } from "./cards";
import {
  describeHeadToHead,
  headToHead,
  powerRankings,
  recordOf,
  roastLines,
  seasonLines,
  teamWeeks,
  weekPlayed,
  weeklyAwards,
  type Award,
  type GradedTradeLite,
  type HeadToHead,
  type OddsMove,
  type PastGame,
  type PowerRow,
  type RoastLine,
  type SeasonLine,
  type TeamWeek,
} from "./stats";

export type GameOfWeek = {
  week: number;
  a: { rosterId: number; team: string; record: string; winPct: number | null };
  b: { rosterId: number; team: string; record: string; winPct: number | null };
  headToHead: HeadToHead;
  headToHeadText: string;
  hook: string;
  /** Season-so-far lines for the card (points, streaks, last meeting). */
  facts: string[];
};

export type Banter = {
  league: string;
  season: number;
  /** The week the awards are for (last week played). */
  week: number | null;
  /** The week being played now (for the game of the week and odds). */
  currentWeek: number;
  weeksPlayed: number[];
  awards: Award[];
  power: PowerRow[];
  /** Biggest title-odds riser and faller since last week (from the app's daily snapshot). */
  swings: { up: PowerRow | null; down: PowerRow | null };
  game: GameOfWeek | null;
  /** Every matchup this week with all-time head-to-head. */
  rivalries: { a: string; b: string; text: string; aWinPct: number | null }[];
  trades: HistoryTradeRow[];
  roasts: { rosterId: number; team: string; lines: RoastLine[] }[];
  lines: (SeasonLine & { team: string })[];
  cards: ShareCard[];
};

type LedgerOdds = { title: Map<number, OddsMove>; playoff: Map<number, OddsMove>; matchup: Map<number, number> };

/** Title / playoff / matchup odds the daily snapshot saved for this week and last week. */
async function ledgerOdds(supabase: SupabaseClient | null, leagueId: string, season: number, week: number): Promise<LedgerOdds> {
  const out: LedgerOdds = { title: new Map(), playoff: new Map(), matchup: new Map() };
  if (!supabase) return out;
  const { data, error } = await supabase
    .from("prediction_log")
    .select("tool, subject, week, prob")
    .eq("sleeper_league_id", leagueId)
    .eq("season", season)
    .eq("source", "schedule")
    .in("tool", ["title_odds", "playoff_odds", "matchup"])
    .in("week", [week, week - 1]);
  if (error || !data) return out;
  type Row = { tool: string; subject: string; week: number; prob: number | null };
  const rows = data as Row[];
  for (const [tool, map] of [
    ["title_odds", out.title],
    ["playoff_odds", out.playoff],
  ] as const) {
    const now = rows.filter((r) => r.tool === tool && r.week === week && r.prob !== null);
    for (const r of now) {
      const before = rows.find((x) => x.tool === tool && x.week === week - 1 && x.subject === r.subject && x.prob !== null);
      map.set(Number(r.subject), { now: Number(r.prob) * 100, before: before ? Number(before.prob) * 100 : null });
    }
  }
  for (const r of rows) if (r.tool === "matchup" && r.week === week && r.prob !== null) out.matchup.set(Number(r.subject), Number(r.prob) * 100);
  return out;
}

/** Every finished regular-season game in past seasons, by manager (owner id). */
async function pastGames(sleeperLeagueId: string, seasons: number): Promise<PastGame[]> {
  const chain = await fetchLeagueSeasonChain(sleeperLeagueId, seasons + 1).catch(() => []);
  const past = chain.slice(1);
  const perSeason = await Promise.all(
    past.map(async (l) => {
      const settings = ((l as unknown as { settings?: Record<string, number> }).settings ?? {}) as Record<string, number>;
      const lastRegular = Math.max(1, (settings.playoff_week_start || 15) - 1);
      const [rosters, weeks] = await Promise.all([
        fetchSleeperRosters(l.league_id).catch(() => [] as SleeperRoster[]),
        Promise.all(Array.from({ length: lastRegular }, (_, i) => fetchMatchups(l.league_id, i + 1, true).catch(() => [] as SleeperMatchup[]))),
      ]);
      const owner = new Map(rosters.map((r) => [r.roster_id, r.owner_id ?? `roster-${r.roster_id}`]));
      const games: PastGame[] = [];
      weeks.forEach((ms, i) => games.push(...gamesFrom(Number(l.season), i + 1, ms, owner)));
      return games;
    })
  );
  return perSeason.flat();
}

function gamesFrom(season: number, week: number, ms: SleeperMatchup[], owner: Map<number, string>): PastGame[] {
  const out: PastGame[] = [];
  const byId = new Map<number, SleeperMatchup[]>();
  for (const m of ms) if (m.matchup_id) byId.set(m.matchup_id, [...(byId.get(m.matchup_id) ?? []), m]);
  for (const pair of byId.values()) {
    if (pair.length !== 2 || !(pair[0].points ?? 0) || !(pair[1].points ?? 0)) continue;
    const [x, y] = pair;
    out.push({ season, week, a: owner.get(x.roster_id) ?? `roster-${x.roster_id}`, b: owner.get(y.roster_id) ?? `roster-${y.roster_id}`, aPoints: x.points ?? 0, bPoints: y.points ?? 0 });
  }
  return out;
}

const r1 = (n: number) => Math.round(n * 10) / 10;

export async function loadBanter(
  sleeperLeagueId: string,
  opts: { supabase?: SupabaseClient | null; week?: number; historySeasons?: number; trades?: boolean } = {}
): Promise<Banter> {
  const [state, league, rosters, users, playerNames] = await Promise.all([
    fetchNflState(),
    fetchSleeperLeague(sleeperLeagueId),
    fetchSleeperRosters(sleeperLeagueId),
    fetchSleeperUsers(sleeperLeagueId),
    fetchPlayerNames().catch(() => new Map<string, { name: string; position: string }>()),
  ]);
  const lookup = buildManagerNameLookup(users, rosters);
  const team = (rid: number) => (lookup[rid]?.name ?? "").trim() || `Team ${rid}`;
  const player = (id: string) => {
    const p = playerNames.get(id);
    if (!p) return { name: id, position: /^[A-Z]{2,3}$/.test(id) ? "DEF" : "?" };
    return { name: p.position === "DEF" ? `${id} D/ST` : p.name, position: p.position };
  };
  const slots = league.roster_positions ?? [];
  const settings = league.settings ?? {};
  const season = Number(league.season || state.season);
  const sameSeason = String(league.season) === String(state.season);
  const playoffStart = settings.playoff_week_start || 15;
  const lastWeek = Math.min(18, sameSeason ? (state.season_type === "regular" ? currentWeek(state) : 18) : 18);
  const liveWeek = sameSeason && state.season_type === "regular" ? currentWeek(state) : lastWeek + 1;

  const [allWeeks, past, odds, trades] = await Promise.all([
    Promise.all(Array.from({ length: lastWeek }, (_, i) => fetchMatchups(sleeperLeagueId, i + 1, !sameSeason).catch(() => [] as SleeperMatchup[]))),
    pastGames(sleeperLeagueId, opts.historySeasons ?? 3),
    ledgerOdds(opts.supabase ?? null, sleeperLeagueId, season, liveWeek),
    opts.trades === false ? Promise.resolve([] as HistoryTradeRow[]) : loadTradeHistory(sleeperLeagueId, 1).catch(() => [] as HistoryTradeRow[]),
  ]);

  const positionOf = (id: string) => player(id).position;
  const played: number[] = [];
  allWeeks.forEach((ms, i) => {
    if (i + 1 < liveWeek && weekPlayed(ms)) played.push(i + 1);
  });
  const week = opts.week && played.includes(opts.week) ? opts.week : played[played.length - 1] ?? null;
  const rowsByWeek = new Map<number, TeamWeek[]>();
  for (const w of played) rowsByWeek.set(w, teamWeeks(w, allWeeks[w - 1], slots, positionOf));
  const regular = played.filter((w) => w < playoffStart && (week === null || w <= week));
  const lines = seasonLines(regular.map((w) => rowsByWeek.get(w)!));
  for (const r of rosters) if (!lines.has(r.roster_id)) lines.set(r.roster_id, emptyLine(r.roster_id));

  const awards = week ? weeklyAwards(rowsByWeek.get(week)!, { team, player }) : [];
  // Odds movement only makes sense for the live week.
  const showingLatest = week === played[played.length - 1];
  const power = powerRankings(lines, team, showingLatest ? odds.title : undefined, showingLatest ? odds.playoff : undefined);
  const moved = power.filter((p) => p.titleMove !== null);
  const up = [...moved].sort((a, b) => b.titleMove! - a.titleMove!)[0] ?? null;
  const down = [...moved].sort((a, b) => a.titleMove! - b.titleMove!)[0] ?? null;
  const swings = { up: up && up.titleMove! >= 1 ? up : null, down: down && down.titleMove! <= -1 ? down : null };

  // This season's games count toward head-to-head too.
  const ownerOf = new Map(rosters.map((r) => [r.roster_id, r.owner_id ?? `roster-${r.roster_id}`]));
  const thisSeason = played.filter((w) => w < playoffStart).flatMap((w) => gamesFrom(season, w, allWeeks[w - 1], ownerOf));
  const games = [...past, ...thisSeason];

  // This week's matchups (the one being played now), closest first by the app's win odds.
  const liveMs = liveWeek <= allWeeks.length ? allWeeks[liveWeek - 1] : await fetchMatchups(sleeperLeagueId, liveWeek).catch(() => [] as SleeperMatchup[]);
  const pairs = new Map<number, number[]>();
  for (const m of liveMs ?? []) if (m.matchup_id) pairs.set(m.matchup_id, [...(pairs.get(m.matchup_id) ?? []), m.roster_id]);
  const rec = (rid: number) => recordOf(lines.get(rid) ?? emptyLine(rid));
  const rivalries = [...pairs.values()]
    .filter((p) => p.length === 2)
    .map(([a, b]) => {
      const h = headToHead(games, ownerOf.get(a)!, ownerOf.get(b)!);
      const aWin = odds.matchup.get(a) ?? null;
      return { aId: a, bId: b, h, aWin, a: team(a), b: team(b), text: describeHeadToHead(h, team(a), team(b)), aWinPct: aWin === null ? null : r1(aWin) };
    });
  const scoreGame = (x: (typeof rivalries)[number]) => {
    const closeness = x.aWin === null ? 0 : 50 - Math.abs(50 - x.aWin);
    const la = lines.get(x.aId);
    const lb = lines.get(x.bId);
    const stakes = (la?.wins ?? 0) + (lb?.wins ?? 0);
    return closeness * 2 + stakes + Math.min(10, x.h.games);
  };
  const best = [...rivalries].sort((x, y) => scoreGame(y) - scoreGame(x))[0];
  const game: GameOfWeek | null =
    best && liveWeek <= 18
      ? {
          week: liveWeek,
          a: { rosterId: best.aId, team: best.a, record: rec(best.aId), winPct: best.aWinPct },
          b: { rosterId: best.bId, team: best.b, record: rec(best.bId), winPct: best.aWinPct === null ? null : r1(100 - best.aWinPct) },
          headToHead: best.h,
          headToHeadText: best.text,
          hook: gameHook(best.a, best.b, best.aWinPct, best.h),
          facts: gameFacts(best.a, best.b, lines.get(best.aId), lines.get(best.bId), best.h),
        }
      : null;

  const gradedLite: GradedTradeLite[] = trades
    .filter((t) => t.season === season)
    .map((t) => ({
      season: t.season,
      week: t.week,
      sides: t.sides.map((s) => ({ rosterId: s.rosterId, team: s.team.trim(), grade: s.grade, share: s.share, got: [...s.players.map((p) => p.name), ...s.picks.map((p) => `${p.season} round ${p.round} pick`)] })),
    }));
  // A trade needs a few weeks of games before it's fair game for a roast.
  const settledTrades = gradedLite.filter((t) => t.season < season || liveWeek - t.week >= 3);
  const titleOf = (rid: number) => power.find((p) => p.rosterId === rid);
  const roasts = rosters
    .map((r) => ({
      rosterId: r.roster_id,
      team: team(r.roster_id),
      lines: roastLines(r.roster_id, lines, team, { titlePct: titleOf(r.roster_id)?.titlePct, titleMove: titleOf(r.roster_id)?.titleMove, trades: settledTrades, awards }),
    }))
    .sort((a, b) => (b.lines[0]?.heat ?? 0) - (a.lines[0]?.heat ?? 0));

  const banter: Banter = {
    league: league.name,
    season,
    week,
    currentWeek: liveWeek,
    weeksPlayed: played,
    awards,
    power,
    swings,
    game,
    rivalries: rivalries.map(({ a, b, text, aWinPct }) => ({ a, b, text, aWinPct })),
    trades: trades.filter((t) => t.season === season).map((t) => ({ ...t, sides: t.sides.map((x) => ({ ...x, team: x.team.trim() })) })),
    roasts,
    lines: [...lines.values()].map((l) => ({ ...l, team: team(l.rosterId) })),
    cards: [],
  };
  banter.cards = await buildCards(banter);
  return banter;
}

function emptyLine(rosterId: number): SeasonLine {
  return { rosterId, wins: 0, losses: 0, ties: 0, pointsFor: 0, pointsAgainst: 0, streak: 0, allPlayWins: 0, allPlayGames: 0, luck: 0, benchLeft: 0, best: null, worst: null, last3: 0 };
}

function gameFacts(a: string, b: string, la: SeasonLine | undefined, lb: SeasonLine | undefined, h: HeadToHead): string[] {
  const out: string[] = [];
  const streak = (n: string, l?: SeasonLine) => (l && Math.abs(l.streak) >= 2 ? `${n} has ${l.streak > 0 ? "won" : "lost"} ${Math.abs(l.streak)} straight.` : null);
  if (la && lb) out.push(`Points this season: ${a} ${Math.round(la.pointsFor)}, ${b} ${Math.round(lb.pointsFor)}.`);
  for (const x of [streak(a, la), streak(b, lb)]) if (x) out.push(x);
  if (h.last) {
    const won = h.last.aPoints > h.last.bPoints ? a : b;
    out.push(`Last meeting: ${won} won ${Math.round(Math.max(h.last.aPoints, h.last.bPoints))}-${Math.round(Math.min(h.last.aPoints, h.last.bPoints))} (${h.last.season} week ${h.last.week}).`);
  }
  return out.slice(0, 3);
}

function gameHook(a: string, b: string, aWin: number | null, h: HeadToHead): string {
  if (aWin !== null && Math.abs(aWin - 50) <= 5) return "The sim calls it a coin flip.";
  if (aWin !== null) return `${aWin > 50 ? a : b} is favored, ${Math.round(Math.max(aWin, 100 - aWin))}% to win.`;
  if (h.biggest) {
    const m = Math.abs(h.biggest.aPoints - h.biggest.bPoints);
    return `Biggest beatdown in this series: ${Math.round(m)} points, ${h.biggest.season} week ${h.biggest.week}.`;
  }
  return "Bragging rights on the line.";
}

const tidy = (raw: string) => {
  const n = raw.trim();
  return n.length > 26 ? `${n.slice(0, 25)}…` : n;
};
const pct = (n: number | null) => (n === null ? "?" : n < 0.1 ? "<0.1" : n < 10 ? n.toFixed(1) : String(Math.round(n)));

/** The share cards for a loaded league, each with a group-chat caption. */
export async function buildCards(b: Banter): Promise<ShareCard[]> {
  const cards: ShareCard[] = [];
  const L = b.league;
  if (b.week && b.awards.length) {
    // Six fit on the card: the best ones, shown in the usual order.
    const priority = ["top", "low", "bench", "blowout", "robbed", "mvp", "close", "stole", "dud"];
    const keep = new Set([...b.awards].sort((x, y) => priority.indexOf(x.key) - priority.indexOf(y.key)).slice(0, 6));
    const top = b.awards.filter((a) => keep.has(a));
    cards.push(
      await makeCard(
        "awards",
        `Week ${b.week} awards`,
        `Week ${b.week} awards are in.\n${b.awards.map((a) => `${a.title}: ${a.line}`).join("\n")}`,
        { k: "awards", L, w: b.week, a: top.map((a) => ({ t: a.title, n: tidy(a.team), s: a.stat })) }
      )
    );
  }
  if (b.power.length) {
    const odds = b.power.some((p) => p.titlePct !== null);
    const shownWeek = b.week ?? b.currentWeek;
    cards.push(
      await makeCard(
        "power",
        "Power rankings",
        `Power rankings after week ${shownWeek}${odds ? " (by title odds from 3,000 simulated seasons)" : ""}:\n${b.power
          .map((p) => `${p.rank}. ${p.team} (${p.record})${p.titlePct !== null ? `, ${pct(p.titlePct)}% title` : ""}${p.rankMove ? ` ${p.rankMove > 0 ? "up" : "down"} ${Math.abs(p.rankMove)}` : ""}`)
          .join("\n")}`,
        { k: "power", L, w: shownWeek, odds, r: b.power.map((p) => ({ n: tidy(p.team), rec: p.record, o: p.titlePct, m: p.rankMove })) }
      )
    );
  }
  if (b.swings.up || b.swings.down) {
    const s = (p: PowerRow | null) => (p ? { n: tidy(p.team), from: r1(p.titlePct! - p.titleMove!), to: p.titlePct! } : null);
    const parts = [
      b.swings.up && `Stock up: ${b.swings.up.team}, title odds ${pct(b.swings.up.titlePct! - b.swings.up.titleMove!)}% to ${pct(b.swings.up.titlePct)}%.`,
      b.swings.down && `Stock down: ${b.swings.down.team}, ${pct(b.swings.down.titlePct! - b.swings.down.titleMove!)}% to ${pct(b.swings.down.titlePct)}%.`,
    ].filter(Boolean);
    cards.push(await makeCard("swing", "Stock up, stock down", parts.join("\n"), { k: "swing", L, w: b.currentWeek, up: s(b.swings.up), down: s(b.swings.down) }));
  }
  if (b.game) {
    const g = b.game;
    cards.push(
      await makeCard(
        "game",
        `Game of the week: ${g.a.team} vs ${g.b.team}`,
        `Game of the week ${g.week}: ${g.a.team} (${g.a.record}) vs ${g.b.team} (${g.b.record}). ${g.headToHeadText} ${g.hook}`,
        {
          k: "game",
          L,
          w: g.week,
          a: { n: tidy(g.a.team), rec: g.a.record, p: g.a.winPct },
          b: { n: tidy(g.b.team), rec: g.b.record, p: g.b.winPct },
          h2h: g.headToHeadText,
          hook: g.hook,
          facts: g.facts,
        }
      )
    );
  }
  const graded = b.trades.filter((t) => t.sides.length === 2 && t.sides.some((s) => s.grade));
  const lopsided = [...graded].sort((x, y) => Math.max(...y.sides.map((s) => s.share)) - Math.max(...x.sides.map((s) => s.share))).slice(0, 3);
  for (const [i, t] of lopsided.entries()) {
    const got = (s: HistoryTradeRow["sides"][number]) => [...s.players.map((p) => p.name), ...s.picks.map((p) => `${p.season} rd ${p.round}${p.became ? ` (${p.became.split(" (")[0]})` : ""}`)];
    cards.push(
      await makeCard(
        `trade-${i}`,
        `Trade grade: ${t.sides.map((s) => s.team).join(" vs ")}`,
        `Trade report card (${t.season} week ${t.week}): ${t.sides.map((s) => `${s.team} ${s.grade ?? "?"} (got ${got(s).join(", ") || "nothing"})`).join(" | ")}. ${t.summary}`,
        { k: "trade", L, when: `${t.season} week ${t.week}`, sides: t.sides.map((s) => ({ n: tidy(s.team), g: s.grade, got: got(s).slice(0, 4), sh: Math.round(s.share) })), sum: t.summary }
      )
    );
  }
  for (const r of b.roasts) {
    if (!r.lines.length) continue;
    cards.push(
      await makeCard(`roast-${r.rosterId}`, `Roast: ${r.team}`, r.lines.slice(0, 3).map((l) => l.text).join("\n"), {
        k: "roast",
        L,
        n: tidy(r.team),
        lines: r.lines.slice(0, 3).map((l) => l.text),
      })
    );
  }
  return cards;
}
