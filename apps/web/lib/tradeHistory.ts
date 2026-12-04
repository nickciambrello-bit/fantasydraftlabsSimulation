// League trade history with a running grade: every completed trade in the last
// few seasons, what each side got, and how much each side has actually gotten
// out of it so far. "Value" = points the received players scored in the
// receiving team's starting lineup from the trade on (that season and every
// season after, so kept players keep counting), plus traded picks: once used,
// the points the drafted player scored for the team that picked him; before
// that, what a pick in that round is typically worth in this league. The grade
// is recalculated every week, so a trade can go from "won" to "lost".

import { buildManagerNameLookup, fetchLeagueSeasonChain, fetchSleeperDraftDetail, fetchSleeperDraftPicks, fetchSleeperDrafts, fetchSleeperRosters, fetchSleeperUsers, type SleeperDraftPick } from "./sleeper";
import { fetchMatchups, fetchTransactions, fetchWinnersBracket, type BracketMatch, type SleeperMatchup } from "./sleeperSeason";
import { fetchPlayerNames } from "./players";

export type RawTrade = {
  type: string;
  status: string;
  leg?: number;
  roster_ids?: number[];
  adds: Record<string, number> | null;
  draft_picks?: { season: string; round: number; roster_id: number; previous_owner_id: number; owner_id: number }[] | null;
};

/** One season of weekly matchups (index 0 = week 1). */
export type SeasonWeeks = { season: number; weeks: SleeperMatchup[][] };
/** One season's draft: its picks and which draft slot each roster had. */
export type DraftInfo = { picks: SleeperDraftPick[]; slotOf: Map<number, number> };

export type Grade = "A" | "B" | "C" | "D" | "F";

/** How a finished (or running) season played out: who made the playoffs and the title-path games. */
export type SeasonOutcome = {
  playoffStart: number;
  /** Teams in the winners' bracket (empty until the regular season ends). */
  playoffTeams: Set<number>;
  /** Winners'-bracket games on the way to the title, by week. */
  titleGames: { week: number; t1: number; t2: number; final: boolean }[];
};

/** Grade credit for a regular-season win the trade added (in starter points). */
export const WIN_VALUE = 25;
/** ...and for a playoff win on the way to the title. */
export const PLAYOFF_WIN_VALUE = 50;
/** A team that missed the playoffs was selling: its trade-season points count this much. */
export const SELLER_SEASON_WEIGHT = 0.25;

export type HistoryPick = {
  season: number;
  round: number;
  fromTeam: string;
  /** Who was taken with it, once that draft happened. */
  became: string | null;
  /** Points so far (used pick) or this league's typical value for the round (not used yet). */
  value: number;
  estimated: boolean;
};

export type HistorySide = {
  rosterId: number;
  team: string;
  players: { id: string; name: string; position: string; starterPoints: number }[];
  picks: HistoryPick[];
  /** Points the received players scored in this team's starting lineup after the trade (all seasons since). */
  starterPoints: number;
  /** starterPoints + pick value. */
  value: number;
  /** This side's share of everything the trade has produced, 0-100. */
  share: number;
  grade: Grade | null;
  /** Games the trade won (or lost) for this team: regular season and on the way to the title. */
  winsAdded: number;
  playoffWinsAdded: number;
  /** The trade decided the title game in this team's favor (or against it, -1). */
  titleSwing: number;
  /** Plain-words context the grade used, e.g. "missed the 2025 playoffs, so 2025 points count a quarter". */
  context: string[];
};

export type GradePoint = { label: string; season: number; week: number; grades: (Grade | null)[]; shares: number[] };

export type HistoryTradeRow = {
  season: number;
  week: number;
  sides: HistorySide[];
  /** e.g. "Team A 412 – Team B 287". */
  score: string;
  summary: string;
  /** Week-by-week share for each side since the trade (for the chart). */
  timeline: { season: number; week: number; shares: number[] }[];
  /** The grade at a few moments: 4 weeks in, end of that season, end of each later season, now. */
  checkpoints: GradePoint[];
};

/** Below this much total value the trade is too young to grade. */
export const MIN_GRADE_VALUE = 25;

/** Grade a side from its share of the value versus an even split. */
export function gradeFor(share: number, sides: number, total: number): Grade | null {
  if (total < MIN_GRADE_VALUE || sides < 2) return null;
  const edge = share - 100 / sides;
  if (edge >= 15) return "A";
  if (edge >= 6) return "B";
  if (edge > -6) return "C";
  if (edge > -15) return "D";
  return "F";
}

const round1 = (x: number) => Math.round(x * 10) / 10;
const after = (s: number, w: number, s0: number, w0: number) => s > s0 || (s === s0 && w >= w0);

/**
 * Typical value of a pick by round in this league: the average starter points a
 * non-keeper pick in that round scored for the team that drafted him in his
 * first season, over the league's finished seasons. Falls back to a generic
 * curve where there's no data.
 */
export function pickRoundValues(seasons: SeasonWeeks[], drafts: Map<number, DraftInfo>): (round: number) => number {
  const sums = new Map<number, { total: number; n: number }>();
  for (const s of seasons) {
    const d = drafts.get(s.season);
    if (!d || !seasonFinished(s)) continue;
    for (const p of d.picks) {
      if (p.is_keeper) continue;
      const pts = pointsFor(s.weeks, p.roster_id, p.player_id, 1);
      const cur = sums.get(p.round) ?? { total: 0, n: 0 };
      cur.total += pts;
      cur.n += 1;
      sums.set(p.round, cur);
    }
  }
  const fallback = (r: number) => Math.max(8, Math.round(160 * Math.pow(0.78, r - 1)));
  const raw = (r: number) => {
    const v = sums.get(r);
    return v && v.n >= 4 ? v.total / v.n : fallback(r);
  };
  // A later round is never worth more than an earlier one (smooths out noise).
  const maxRound = Math.max(20, ...sums.keys());
  const curve: number[] = [];
  for (let r = 1; r <= maxRound; r++) curve[r] = round1(Math.min(raw(r), r > 1 ? curve[r - 1] : Infinity));
  return (r: number) => curve[r] ?? round1(Math.min(fallback(r), curve[maxRound]));
}

function seasonFinished(s: SeasonWeeks): boolean {
  // Regular season played through (week 14 has scores).
  return (s.weeks[13] ?? []).some((m) => (m.points ?? 0) > 0);
}

/** Starter points a player scored for one roster in one season, from `fromWeek` on. */
function pointsFor(weeks: SleeperMatchup[][], rosterId: number, playerId: string, fromWeek: number, toWeek = Infinity): number {
  let pts = 0;
  weeks.forEach((ms, i) => {
    const w = i + 1;
    if (w < fromWeek || w > toWeek) return;
    const m = ms.find((x) => x.roster_id === rosterId);
    if (m?.starters?.includes(playerId)) pts += m.players_points?.[playerId] ?? 0;
  });
  return pts;
}

/** Weeks with games played in a season (points on the board). */
function playedWeeks(s: SeasonWeeks): number {
  let last = 0;
  s.weeks.forEach((ms, i) => {
    if (ms.some((m) => (m.points ?? 0) > 0)) last = i + 1;
  });
  return last;
}

/**
 * Grades one trade as of the latest week played. `seasons` = every season from
 * the trade's season to now (any order). `drafts` by season. `roundValue` from
 * pickRoundValues.
 */
export function gradeTrade(
  t: RawTrade,
  season: number,
  seasons: SeasonWeeks[],
  drafts: Map<number, DraftInfo>,
  roundValue: (round: number) => number,
  teamName: (rosterId: number) => string,
  player: (id: string) => { name: string; position: string },
  outcomes: Map<number, SeasonOutcome> = new Map()
): HistoryTradeRow {
  const week = t.leg ?? 1;
  const ordered = [...seasons].sort((a, b) => a.season - b.season).filter((s) => s.season >= season);
  const rids = t.roster_ids ?? [];

  // Every (season, week) from the trade to now, in order.
  const clock: { season: number; week: number; s: SeasonWeeks }[] = [];
  for (const s of ordered) {
    const last = playedWeeks(s);
    for (let w = 1; w <= last; w++) if (after(s.season, w, season, week)) clock.push({ season: s.season, week: w, s });
  }

  type PickRef = { season: number; round: number; origRid: number; owner: number; used: SleeperDraftPick | null };
  const pickRefs: PickRef[] = (t.draft_picks ?? []).map((p) => {
    const d = drafts.get(Number(p.season));
    const slot = d?.slotOf.get(p.roster_id);
    const used = d && slot !== undefined ? d.picks.find((x) => x.round === p.round && x.draft_slot === slot) ?? null : null;
    return { season: Number(p.season), round: p.round, origRid: p.roster_id, owner: p.owner_id, used };
  });
  const seasonLen = (yr: number) => {
    const s = ordered.find((x) => x.season === yr);
    return Math.max(1, s ? Math.max(playedWeeks(s), Math.min(17, s.weeks.filter((ms) => ms.length > 0).length)) : 17);
  };

  /**
   * A traded pick's value through (season S, week W). Not used yet (or no draft
   * data): the round's typical value. Used: the drafted player's starter points
   * for whoever made the pick, plus the round's typical value for the part of
   * his first season still to come.
   */
  const pickValue = (p: PickRef, S: number, W: number): { value: number; estimated: boolean } => {
    const est = roundValue(p.round);
    if (S < p.season || !p.used) return { value: est, estimated: true };
    const used = p.used;
    let actual = 0;
    for (const x of ordered) if (x.season >= p.season && x.season <= S) actual += pointsFor(x.weeks, used.roster_id, used.player_id, 1, x.season === S ? W : Infinity);
    const done = S > p.season ? 1 : Math.min(1, W / seasonLen(p.season));
    return { value: actual + est * (1 - done), estimated: done < 1 };
  };

  // ---- What the trade did to winning, week by week.
  const adds = Object.entries(t.adds ?? {});
  const gotPlayers = (rid: number) => adds.filter(([, r]) => r === rid).map(([id]) => id);
  const gavePlayers = (rid: number) => adds.filter(([, r]) => r !== rid).map(([id]) => id);
  /** Players this side has from the trade in a season: the ones it got, plus players drafted with picks it got. */
  const tradeIds = (rid: number, yr: number) => [
    ...gotPlayers(rid),
    ...pickRefs.filter((p) => p.owner === rid && p.used && p.used.roster_id === rid && yr >= p.season).map((p) => p.used!.player_id),
  ];
  /** Players it would have had without the trade: the ones it gave, plus players taken with picks it gave. */
  const lostIds = (rid: number, yr: number) => [
    ...gavePlayers(rid),
    ...pickRefs.filter((p) => p.owner !== rid && p.used && yr >= p.season).map((p) => p.used!.player_id),
  ];
  const posOf = (id: string) => player(id).position;

  /** A player's average points per game in a season (any roster), to pick subs without hindsight. */
  const avgCache = new Map<string, number>();
  const seasonAvg = (yr: number, id: string) => {
    const key = `${yr}|${id}`;
    if (avgCache.has(key)) return avgCache.get(key)!;
    let tot = 0;
    let n = 0;
    for (const ms of ordered.find((x) => x.season === yr)?.weeks ?? [])
      for (const m of ms) {
        const v = m.players_points?.[id];
        if (v !== undefined && v !== 0) {
          tot += v;
          n += 1;
        }
      }
    const avg = n ? tot / n : 0;
    avgCache.set(key, avg);
    return avg;
  };
  const FLEX = new Set(["RB", "WR", "TE"]);
  const fits = (sub: string, slotPlayer: string) => posOf(sub) === posOf(slotPlayer) || (FLEX.has(posOf(sub)) && FLEX.has(posOf(slotPlayer)));

  /**
   * A team's score that week without the trade. Each starter it had from the
   * trade is replaced: first by a player it gave up in the trade (same
   * position, else RB/WR/TE for RB/WR/TE), else by its best bench player at
   * that position by season average. Subs are chosen without knowing that
   * week's scores, and score what they really scored that week.
   */
  const withoutTrade = (rid: number, yr: number, ms: SleeperMatchup[]) => {
    const m = ms.find((x) => x.roster_id === rid);
    if (!m) return null;
    const actual = m.points ?? 0;
    const mine = new Set(tradeIds(rid, yr));
    const started = (m.starters ?? []).filter((id) => mine.has(id));
    if (started.length === 0) return { actual, without: actual };
    const anyPts = (id: string) => {
      for (const x of ms) if (x.players_points && id in x.players_points) return x.players_points[id] ?? 0;
      return 0;
    };
    const byAvg = (ids: string[]) => [...ids].sort((x, y) => seasonAvg(yr, y) - seasonAvg(yr, x));
    const lost = byAvg(lostIds(rid, yr));
    const bench = byAvg((m.players ?? []).filter((id) => !(m.starters ?? []).includes(id) && !mine.has(id)));
    const usedSubs = new Set<string>();
    let without = actual;
    for (const id of byAvg(started)) {
      without -= m.players_points?.[id] ?? 0;
      const sub =
        lost.find((x) => !usedSubs.has(x) && posOf(x) === posOf(id)) ??
        lost.find((x) => !usedSubs.has(x) && fits(x, id)) ??
        bench.find((x) => !usedSubs.has(x) && posOf(x) === posOf(id));
      if (sub) {
        usedSubs.add(sub);
        without += lost.includes(sub) ? anyPts(sub) : m.players_points?.[sub] ?? 0;
      }
    }
    return { actual, without };
  };
  const result = (a: number, b: number) => (a > b ? 1 : a < b ? 0 : 0.5);
  /** Per clock step and side: [regular-season wins added, playoff wins added, title swing]. */
  const swing = clock.map((c) => {
    const out = rids.map(() => [0, 0, 0]);
    const ms = c.s.weeks[c.week - 1] ?? [];
    const o = outcomes.get(c.season);
    const playoffStart = o?.playoffStart ?? 15;
    rids.forEach((rid, i) => {
      const me = withoutTrade(rid, c.season, ms);
      if (!me || me.actual === me.without) return;
      let oppId: number | undefined;
      let titleGame: { final: boolean } | undefined;
      if (c.week < playoffStart) {
        const m = ms.find((x) => x.roster_id === rid);
        oppId = m?.matchup_id == null ? undefined : ms.find((x) => x.matchup_id === m.matchup_id && x.roster_id !== rid)?.roster_id;
      } else {
        const g = o?.titleGames.find((x) => x.week === c.week && (x.t1 === rid || x.t2 === rid));
        if (!g) return;
        oppId = g.t1 === rid ? g.t2 : g.t1;
        titleGame = g;
      }
      if (oppId === undefined) return;
      const opp = rids.includes(oppId) ? withoutTrade(oppId, c.season, ms) : null;
      const oppActual = ms.find((x) => x.roster_id === oppId)?.points ?? 0;
      const flip = result(me.actual, oppActual) - result(me.without, opp ? opp.without : oppActual);
      if (!titleGame) out[i][0] = flip;
      else {
        out[i][1] = flip;
        if (titleGame.final) out[i][2] = flip;
      }
    });
    return out;
  });

  /** Did this team miss the playoffs in the trade's season (so it was selling)? */
  const missedPlayoffs = (rid: number) => {
    const o = outcomes.get(season);
    const s0 = ordered.find((x) => x.season === season);
    // Sleeper shows a projected bracket mid-season; only trust it once the regular season is over.
    const settled = !!o && !!s0 && playedWeeks(s0) >= o.playoffStart;
    return settled && o!.playoffTeams.size > 0 && !o!.playoffTeams.has(rid);
  };
  const madePlayoffs = (rid: number) => {
    const o = outcomes.get(season);
    const s0 = ordered.find((x) => x.season === season);
    return !!o && !!s0 && playedWeeks(s0) >= o.playoffStart && o.playoffTeams.has(rid);
  };

  /** Value of each side through (season S, week W), inclusive: points (in context), wins and picks. */
  const valueThrough = (S: number, W: number) =>
    rids.map((rid, i) => {
      let v = 0;
      const sellerWeight = missedPlayoffs(rid) ? SELLER_SEASON_WEIGHT : 1;
      for (const id of gotPlayers(rid)) {
        for (const s of ordered) {
          if (s.season > S) break;
          const pts = pointsFor(s.weeks, rid, id, s.season === season ? week : 1, s.season === S ? W : Infinity);
          v += s.season === season ? pts * sellerWeight : pts;
        }
      }
      clock.forEach((c, k) => {
        if (!after(S, W, c.season, c.week)) return;
        v += swing[k][i][0] * WIN_VALUE + swing[k][i][1] * PLAYOFF_WIN_VALUE;
      });
      for (const p of pickRefs) if (p.owner === rid) v += pickValue(p, S, W).value;
      return Math.max(0, v);
    });

  const shares = (vals: number[]) => {
    const tot = vals.reduce((a, b) => a + b, 0);
    return vals.map((v) => (tot > 0 ? Math.round((v / tot) * 1000) / 10 : 100 / Math.max(1, vals.length)));
  };
  const gradesAt = (vals: number[]) => {
    const tot = vals.reduce((a, b) => a + b, 0);
    return shares(vals).map((sh) => gradeFor(sh, vals.length, tot));
  };

  const now = clock[clock.length - 1];
  const nowVals = now ? valueThrough(now.season, now.week) : valueThrough(season, week - 1);
  const nowShares = shares(nowVals);
  const nowGrades = gradesAt(nowVals);

  const sides: HistorySide[] = rids.map((rid, i) => {
    const players = Object.entries(t.adds ?? {})
      .filter(([, r]) => r === rid)
      .map(([id]) => {
        let pts = 0;
        for (const s of ordered) pts += pointsFor(s.weeks, rid, id, s.season === season ? week : 1);
        return { id, ...player(id), starterPoints: round1(pts) };
      });
    const picks: HistoryPick[] = pickRefs
      .filter((p) => p.owner === rid)
      .map((p) => {
        let became: string | null = null;
        if (p.used) {
          const m = p.used.metadata ?? {};
          became = `${`${m.first_name ?? ""} ${m.last_name ?? ""}`.trim() || player(p.used.player_id).name}${m.position ? ` (${m.position})` : ""}${p.used.is_keeper ? ", as a keeper" : ""}`;
        }
        const { value, estimated } = now ? pickValue(p, now.season, now.week) : pickValue(p, season, week);
        return { season: p.season, round: p.round, fromTeam: teamName(p.origRid), became, value: round1(value), estimated };
      });
    const starterPoints = round1(players.reduce((s, p) => s + p.starterPoints, 0));
    const winsAdded = swing.reduce((a, w) => a + w[i][0], 0);
    const playoffWinsAdded = swing.reduce((a, w) => a + w[i][1], 0);
    const titleSwing = swing.reduce((a, w) => a + w[i][2], 0);
    const context: string[] = [];
    if (missedPlayoffs(rid) && players.length > 0) context.push(`missed the ${season} playoffs, so its ${season} points from the trade count a quarter`);
    if (madePlayoffs(rid) && players.length > 0) context.push(`made the ${season} playoffs`);
    return {
      rosterId: rid,
      team: teamName(rid),
      players,
      picks,
      starterPoints,
      value: round1(nowVals[i]),
      share: nowShares[i],
      grade: nowGrades[i],
      winsAdded,
      playoffWinsAdded,
      titleSwing,
      context,
    };
  });

  const timeline = clock.map((c) => ({ season: c.season, week: c.week, shares: shares(valueThrough(c.season, c.week)) }));

  // Grade at a few moments, oldest first; where two land on the same week the later label wins ("Now").
  const marks = new Map<string, { label: string; c: { season: number; week: number } }>();
  const mark = (label: string, c: { season: number; week: number } | undefined) => c && marks.set(`${c.season}-${c.week}`, { label, c });
  if (clock[3]?.season === season) mark("4 weeks later", clock[3]);
  for (const s of ordered) mark(`End of ${s.season}`, [...clock].reverse().find((c) => c.season === s.season && c.week >= 14));
  mark("Now", now);
  const checkpoints: GradePoint[] = [...marks.values()]
    .sort((x, y) => x.c.season - y.c.season || x.c.week - y.c.week)
    .map(({ label, c }) => {
      const vals = valueThrough(c.season, c.week);
      return { label, season: c.season, week: c.week, grades: gradesAt(vals), shares: shares(vals) };
    });

  const score = sides.map((s) => `${s.team} ${Math.round(s.value)}`).join(" – ");
  let summary = "";
  if (sides.length >= 2) {
    const total = nowVals.reduce((a, b) => a + b, 0);
    const best = [...sides].sort((a, b) => b.share - a.share)[0];
    const pending = sides.some((s) => s.picks.some((p) => p.estimated));
    if (total < MIN_GRADE_VALUE) summary = "Too early to grade.";
    else if (best.grade === "C") summary = `About even so far${pending ? ", with picks still to be used" : ""}.`;
    else summary = `${best.team} is winning it so far (${Math.round(best.share)}% of the value)${pending ? "; unused picks count at their typical value" : ""}.`;
    const wins = sides
      .map((sd) => {
        const bits: string[] = [];
        if (sd.winsAdded) bits.push(`${sd.winsAdded > 0 ? "+" : ""}${sd.winsAdded} win${Math.abs(sd.winsAdded) === 1 ? "" : "s"}`);
        if (sd.playoffWinsAdded) bits.push(`${sd.playoffWinsAdded > 0 ? "+" : ""}${sd.playoffWinsAdded} playoff win${Math.abs(sd.playoffWinsAdded) === 1 ? "" : "s"}`);
        if (sd.titleSwing > 0) bits.push("won it the title");
        if (sd.titleSwing < 0) bits.push("cost it the title");
        return bits.length ? `${sd.team}: ${bits.join(", ")}` : "";
      })
      .filter(Boolean);
    if (wins.length) summary += ` Games it swung: ${wins.join("; ")}.`;
    const first = checkpoints[0];
    if (first && checkpoints.length > 1 && first.grades.join() !== nowGrades.join()) {
      const i = sides.indexOf(best);
      if (first.grades[i] && nowGrades[i] && first.grades[i] !== nowGrades[i]) summary += ` ${best.team} went from ${first.grades[i]} to ${nowGrades[i]} since ${first.label.toLowerCase()}.`;
    }
  }
  return { season, week, sides, score, summary, timeline, checkpoints };
}

/** Who made the playoffs and the title-path games, from Sleeper's winners' bracket. */
export function seasonOutcome(bracket: BracketMatch[], playoffStart: number): SeasonOutcome {
  const num = (x: unknown) => (typeof x === "number" ? x : null);
  const playoffTeams = new Set<number>();
  const titleGames: SeasonOutcome["titleGames"] = [];
  for (const g of bracket) {
    const t1 = num(g.t1);
    const t2 = num(g.t2);
    if (t1 !== null) playoffTeams.add(t1);
    if (t2 !== null) playoffTeams.add(t2);
    const from = g as unknown as { t1_from?: { w?: number }; t2_from?: { w?: number } };
    const titlePath = g.r === 1 || (from.t1_from?.w !== undefined && from.t2_from?.w !== undefined);
    if (titlePath && t1 !== null && t2 !== null) titleGames.push({ week: playoffStart + g.r - 1, t1, t2, final: g.p === 1 });
  }
  return { playoffStart, playoffTeams, titleGames };
}

/** Every completed trade in the last `seasons` seasons, newest first, graded as of now. */
export async function loadTradeHistory(sleeperLeagueId: string, seasons = 3): Promise<HistoryTradeRow[]> {
  const [chain, names] = await Promise.all([fetchLeagueSeasonChain(sleeperLeagueId, seasons + 1), fetchPlayerNames().catch(() => new Map())]);
  const player = (id: string) => names.get(id) ?? { name: id, position: "?" };

  const drafts = new Map<number, DraftInfo>();
  const seasonWeeks: SeasonWeeks[] = [];
  const perSeason = await Promise.all(
    chain.map(async (l, idx) => {
      const past = idx > 0;
      const [list, picks, users, rosters, txWeeks, matchupWeeks, bracket] = await Promise.all([
        fetchSleeperDrafts(l.league_id).catch(() => []),
        fetchSleeperDraftPicks(l.league_id).catch(() => [] as SleeperDraftPick[]),
        fetchSleeperUsers(l.league_id).catch(() => []),
        fetchSleeperRosters(l.league_id).catch(() => []),
        idx < seasons ? Promise.all(Array.from({ length: 18 }, (_, i) => fetchTransactions(l.league_id, i + 1, past).catch(() => []))) : Promise.resolve([]),
        Promise.all(Array.from({ length: 18 }, (_, i) => fetchMatchups(l.league_id, i + 1).catch(() => [] as SleeperMatchup[]))),
        fetchWinnersBracket(l.league_id).catch(() => [] as BracketMatch[]),
      ]);
      // The drafts list leaves out slot_to_roster_id; the draft itself has it.
      const draftId = (list[0] as { draft_id?: string } | undefined)?.draft_id;
      const draft = draftId ? ((await fetchSleeperDraftDetail(draftId).catch(() => null)) as { slot_to_roster_id?: Record<string, number> | null } | null) : null;
      const slotOf = new Map<number, number>();
      for (const [slot, rid] of Object.entries(draft?.slot_to_roster_id ?? {})) slotOf.set(rid, Number(slot));
      const playoffStart = Number((l as { settings?: { playoff_week_start?: number } }).settings?.playoff_week_start) || 15;
      return { season: Number(l.season), idx, picks, slotOf, users, rosters, txWeeks, matchupWeeks, outcome: seasonOutcome(bracket, playoffStart) };
    })
  );
  const outcomes = new Map<number, SeasonOutcome>();
  for (const s of perSeason) {
    outcomes.set(s.season, s.outcome);
    drafts.set(s.season, { picks: s.picks, slotOf: s.slotOf });
    seasonWeeks.push({ season: s.season, weeks: s.matchupWeeks });
  }
  const roundValue = pickRoundValues(seasonWeeks, drafts);

  const rows: HistoryTradeRow[] = [];
  for (const s of perSeason) {
    if (s.idx >= seasons) continue;
    const lookup = buildManagerNameLookup(s.users, s.rosters);
    const teamName = (rid: number) => lookup[rid]?.name ?? `Team ${rid}`;
    s.txWeeks.forEach((tx, i) => {
      for (const t of tx as unknown as RawTrade[]) {
        if (t.type !== "trade" || t.status !== "complete" || !t.roster_ids?.length) continue;
        rows.push(gradeTrade({ ...t, leg: t.leg ?? i + 1 }, s.season, seasonWeeks, drafts, roundValue, teamName, player, outcomes));
      }
    });
  }
  return rows.sort((a, b) => b.season - a.season || b.week - a.week);
}
