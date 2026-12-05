// Loads everything Monte (the Trash talk tab and the league_storylines Claude
// tool) needs: the week's results, the season so far, head-to-head history
// from past seasons and trades, then picks the storylines worth telling.
// Plain facts only: records, points, scores, streaks, bench points, trades.
// No odds, projections, grades or percentages (Nick, 2026-12-04).

import { buildManagerNameLookup, fetchLeagueSeasonChain, fetchSleeperLeague, fetchSleeperRosters, fetchSleeperUsers, type SleeperRoster } from "../sleeper";
import { currentWeek, fetchMatchups, fetchNflState, type SleeperMatchup } from "../sleeperSeason";
import { fetchPlayerNames } from "../players";
import { loadTradeHistory, type HistoryTradeRow } from "../tradeHistory";
import { makeCard, type ShareCard } from "./cards";
import { recordOf, seasonLines, teamWeeks, weekPlayed, type PastGame, type SeasonLine, type TeamWeek } from "./stats";
import { cardOfTheWeek, pickStorylines, rivalries, roastTeam, standings, type Rivalry, type StoryInput, type Storyline, type TradeLite } from "./storylines";

export type WeekResult = { winner: string; loser: string; winnerPoints: number; loserPoints: number };

export type Banter = {
  league: string;
  season: number;
  /** The week just played (null before week 1). */
  week: number | null;
  /** The week being played now. */
  currentWeek: number;
  weeksPlayed: number[];
  storylines: Storyline[];
  /** One standout story for the week just played. */
  cardOfTheWeek: Storyline | null;
  rivalries: Rivalry[];
  roasts: { rosterId: number; team: string; lines: string[] }[];
  standings: { team: string; record: string; pointsFor: number; pointsAgainst: number; streak: number; benchPointsLeft: number; seasonHigh: number | null; seasonLow: number | null }[];
  results: WeekResult[];
  trades: TradeLite[];
  cards: ShareCard[];
};

/** Every finished regular-season game in past seasons, by manager (owner id). */
async function pastGames(sleeperLeagueId: string, seasons: number): Promise<PastGame[]> {
  const chain = await fetchLeagueSeasonChain(sleeperLeagueId, seasons + 1).catch(() => []);
  const perSeason = await Promise.all(
    chain.slice(1).map(async (l) => {
      const settings = ((l as unknown as { settings?: Record<string, number> }).settings ?? {}) as Record<string, number>;
      const lastRegular = Math.max(1, (settings.playoff_week_start || 15) - 1);
      const [rosters, weeks] = await Promise.all([
        fetchSleeperRosters(l.league_id).catch(() => [] as SleeperRoster[]),
        Promise.all(Array.from({ length: lastRegular }, (_, i) => fetchMatchups(l.league_id, i + 1, true).catch(() => [] as SleeperMatchup[]))),
      ]);
      const owner = new Map(rosters.map((r) => [r.roster_id, r.owner_id ?? `roster-${r.roster_id}`]));
      return weeks.flatMap((ms, i) => gamesFrom(Number(l.season), i + 1, ms, owner));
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

function emptyLine(rosterId: number): SeasonLine {
  return { rosterId, wins: 0, losses: 0, ties: 0, pointsFor: 0, pointsAgainst: 0, streak: 0, allPlayWins: 0, allPlayGames: 0, luck: 0, benchLeft: 0, best: null, worst: null, last3: 0 };
}

const ordinalRound = (r: number) => `${r}${r === 1 ? "st" : r === 2 ? "nd" : r === 3 ? "rd" : "th"}`;

/** Trades with what each side got and the points those players have scored for their new team since. */
export function tradeLite(rows: HistoryTradeRow[], nameOf: (rosterId: number, fallback: string) => string = (_r, f) => f): TradeLite[] {
  return rows
    .filter((t) => t.sides.length === 2)
    .map((t) => ({
      season: t.season,
      week: t.week,
      sides: t.sides.map((s) => ({
        team: nameOf(s.rosterId, s.team.trim()),
        players: s.players.map((p) => ({ name: p.name, points: p.starterPoints })),
        picks: s.picks.map((p) => `a ${p.season} ${ordinalRound(p.round)}${p.became ? ` (${p.became.split(" (")[0]})` : ""}`),
      })),
    }));
}

export async function loadBanter(sleeperLeagueId: string, opts: { week?: number; historySeasons?: number; trades?: boolean } = {}): Promise<Banter> {
  const [state, league, rosters, users, playerNames] = await Promise.all([
    fetchNflState(),
    fetchSleeperLeague(sleeperLeagueId),
    fetchSleeperRosters(sleeperLeagueId),
    fetchSleeperUsers(sleeperLeagueId),
    fetchPlayerNames().catch(() => new Map<string, { name: string; position: string }>()),
  ]);
  const lookup = buildManagerNameLookup(users, rosters);
  const team = (rid: number) => (lookup[rid]?.name ?? "").trim() || `Team ${rid}`;
  const positionOf = (id: string) => playerNames.get(id)?.position ?? (/^[A-Z]{2,3}$/.test(id) ? "DEF" : "?");
  const slots = league.roster_positions ?? [];
  const settings = league.settings ?? {};
  const season = Number(league.season || state.season);
  const sameSeason = String(league.season) === String(state.season);
  const playoffStart = settings.playoff_week_start || 15;
  const lastWeek = Math.min(18, sameSeason && state.season_type === "regular" ? currentWeek(state) : 18);
  const liveWeek = sameSeason && state.season_type === "regular" ? currentWeek(state) : lastWeek + 1;

  const [allWeeks, past, tradeRows] = await Promise.all([
    Promise.all(Array.from({ length: lastWeek }, (_, i) => fetchMatchups(sleeperLeagueId, i + 1, !sameSeason).catch(() => [] as SleeperMatchup[]))),
    pastGames(sleeperLeagueId, opts.historySeasons ?? 3),
    opts.trades === false ? Promise.resolve([] as HistoryTradeRow[]) : loadTradeHistory(sleeperLeagueId, 2).catch(() => [] as HistoryTradeRow[]),
  ]);

  const played: number[] = [];
  allWeeks.forEach((ms, i) => {
    if (i + 1 < liveWeek && weekPlayed(ms)) played.push(i + 1);
  });
  const week = opts.week && played.includes(opts.week) ? opts.week : played[played.length - 1] ?? null;
  const rowsByWeek = new Map<number, TeamWeek[]>();
  for (const w of played) rowsByWeek.set(w, teamWeeks(w, allWeeks[w - 1], slots, positionOf));
  const ownerOf = new Map(rosters.map((r) => [r.roster_id, r.owner_id ?? `roster-${r.roster_id}`]));
  const games = [...past, ...played.filter((w) => w < playoffStart).flatMap((w) => gamesFrom(season, w, allWeeks[w - 1], ownerOf))];

  // The matchups being played now (or, looking back at an old week, the week after it).
  const nextWeek = week !== null && opts.week ? week + 1 : liveWeek;
  const nextMs = nextWeek <= allWeeks.length ? allWeeks[nextWeek - 1] : await fetchMatchups(sleeperLeagueId, nextWeek).catch(() => [] as SleeperMatchup[]);
  const pairs = new Map<number, number[]>();
  for (const m of nextMs ?? []) if (m.matchup_id) pairs.set(m.matchup_id, [...(pairs.get(m.matchup_id) ?? []), m.roster_id]);

  // Today's team names (roster ids carry over between seasons), so old trades read right.
  const trades = tradeLite(tradeRows, (rid, fallback) => (rosters.some((r) => r.roster_id === rid) ? team(rid) : fallback));
  const nameToRid = new Map(rosters.map((r) => [team(r.roster_id), r.roster_id]));
  const traders = new Set(trades.flatMap((t) => t.sides.map((s) => nameToRid.get(s.team)).filter((x): x is number => x !== undefined)));

  /** Everything the storyline picker needs, as of the end of week `w`. */
  const inputFor = (w: number | null): StoryInput => {
    const lines = seasonLines(played.filter((x) => x < playoffStart && (w === null || x <= w)).map((x) => rowsByWeek.get(x)!));
    for (const r of rosters) if (!lines.has(r.roster_id)) lines.set(r.roster_id, emptyLine(r.roster_id));
    // Players need a few weeks in their new lineup before a trade is fair game.
    const cutoffWeek = (w ?? liveWeek) - 3;
    return {
      lines,
      team,
      week: w ? rowsByWeek.get(w)! : null,
      weekNumber: w,
      upcoming: [...pairs.values()].filter((p) => p.length === 2).map((p) => [p[0], p[1]] as [number, number]),
      upcomingWeek: nextWeek,
      ownerOf: (rid) => ownerOf.get(rid) ?? `roster-${rid}`,
      games,
      trades,
      traders,
      tradeCutoff: cutoffWeek >= 1 ? { season, week: cutoffWeek } : { season: season - 1, week: 99 },
      playoffTeams: settings.playoff_teams || 6,
      playoffStart,
    };
  };
  const input = inputFor(week);
  const lines = input.lines;
  const storylines = pickStorylines(input);
  // Card of the week: skip whatever was the pick a week earlier.
  const prevWeek = week !== null ? played.filter((w) => w < week).pop() ?? null : null;
  const previous = prevWeek !== null ? cardOfTheWeek(pickStorylines(inputFor(prevWeek))) : null;
  const featured = cardOfTheWeek(storylines, previous);
  const rivals = nextWeek <= 18 ? rivalries(input) : [];
  const roasts = rosters
    .map((r) => ({ rosterId: r.roster_id, team: team(r.roster_id), lines: roastTeam(r.roster_id, storylines, input) }))
    .filter((r) => r.lines.length > 0);
  const results: WeekResult[] = (week ? rowsByWeek.get(week)! : [])
    .filter((t) => t.opponentPoints !== null && t.points > t.opponentPoints)
    .map((t) => ({ winner: team(t.rosterId), loser: team(t.opponent!), winnerPoints: t.points, loserPoints: t.opponentPoints! }));

  const banter: Banter = {
    league: league.name,
    season,
    week,
    currentWeek: nextWeek,
    weeksPlayed: played,
    storylines,
    cardOfTheWeek: featured,
    rivalries: rivals,
    roasts,
    standings: standings(lines).map((l) => ({
      team: team(l.rosterId),
      record: recordOf(l),
      pointsFor: Math.round(l.pointsFor),
      pointsAgainst: Math.round(l.pointsAgainst),
      streak: l.streak,
      benchPointsLeft: Math.round(l.benchLeft),
      seasonHigh: l.best?.points ?? null,
      seasonLow: l.worst?.points ?? null,
    })),
    results,
    trades,
    cards: [],
  };
  banter.cards = await buildCards(banter);
  return banter;
}

const tidy = (raw: string) => {
  const n = raw.trim();
  return n.length > 26 ? `${n.slice(0, 25)}…` : n;
};
const caption = (s: Storyline) => [s.headline, ...s.facts].join(" ");

/** Share cards: the top storylines, the game of the week and a roast per team. */
export async function buildCards(b: Banter): Promise<ShareCard[]> {
  const cards: ShareCard[] = [];
  const L = b.league;
  if (b.cardOfTheWeek && b.week) {
    const s = b.cardOfTheWeek;
    cards.push(await makeCard("card-of-the-week", `Card of the week: ${s.label}`, `Monte's card of the week ${b.week}: ${caption(s)}`, { k: "story", L, label: s.label, h: s.headline, f: s.facts.slice(0, 4), cw: b.week }));
  }
  const top = b.storylines.filter((s) => s !== b.cardOfTheWeek).slice(0, 5);
  const toilet = b.storylines.find((s) => s.kind === "toilet");
  if (toilet && !top.includes(toilet)) top.push(toilet);
  for (const [i, s] of top.entries()) cards.push(await makeCard(`story-${i}`, s.label, caption(s), { k: "story", L, label: s.label, h: s.headline, f: s.facts.slice(0, 4) }));
  const g = b.rivalries[0];
  if (g)
    cards.push(
      await makeCard("game", `Game of the week: ${g.a.team} vs ${g.b.team}`, `Game of the week: ${g.a.team} (${g.a.record}) vs ${g.b.team} (${g.b.record}). ${g.lines.join(" ")}`, {
        k: "rivalry",
        L,
        w: g.week,
        a: { n: tidy(g.a.team), rec: g.a.record, pf: g.a.pointsFor },
        b: { n: tidy(g.b.team), rec: g.b.record, pf: g.b.pointsFor },
        lines: g.lines,
      })
    );
  for (const r of b.roasts)
    cards.push(await makeCard(`roast-${r.rosterId}`, `Roast: ${r.team}`, r.lines.slice(0, 3).join("\n"), { k: "roast", L, n: tidy(r.team), lines: r.lines.slice(0, 3) }));
  return cards;
}
