// Scoring the ledger: once a week's games are over, fill in what actually
// happened for every saved prediction from that week.
//
//  - player_points, waiver_add: the player's actual points (league scoring);
//  - matchup, start_sit: the team's actual score and whether it won; start/sit
//    also records what the recommended lineup actually scored vs the lineup
//    the manager set;
//  - faab_bid: the winning bid if someone claimed him (the bids are graded
//    against it);
//  - playoff_odds / title_odds: once the playoff field / champion is known;
//  - trade: left for the end-of-season review.

import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchSleeperLeague } from "../sleeper";
import {
  currentWeek,
  fetchMatchups,
  fetchNflState,
  fetchTransactions,
  fetchWeekStats,
  fetchWinnersBracket,
  statPoints,
  type BracketMatch,
  type NflState,
  type SleeperMatchup,
} from "../sleeperSeason";
import { upsertRows, type LedgerRow } from "./log";

type WeekData = { matchups: SleeperMatchup[]; stats: Map<string, number>; claims: Map<string, number> | null };

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Is this week's football over (as of `now`)? */
function weekDone(state: NflState, season: number, week: number, now: Date) {
  if (season < Number(state.season)) return true;
  if (season > Number(state.season)) return false;
  if (state.season_type !== "regular" && state.season_type !== "pre") return true;
  return week < currentWeek(state, now);
}

export async function scoreLedger(client: SupabaseClient, options: { leagueIds?: string[]; userId?: string; now?: Date; limit?: number } = {}) {
  const now = options.now ?? new Date();
  let query = client.from("prediction_log").select("*").is("scored_at", null).neq("tool", "trade").order("week").limit(options.limit ?? 4000);
  // A signed-in person can only update their own rows; the service key updates all.
  if (options.userId) query = query.eq("user_id", options.userId);
  if (options.leagueIds?.length) query = query.in("sleeper_league_id", options.leagueIds);
  const { data, error } = await query;
  if (error) return { scored: 0, error: error.message };
  const rows = (data ?? []) as LedgerRow[];
  if (!rows.length) return { scored: 0 };

  const state = await fetchNflState();
  const leagues = new Map<string, Awaited<ReturnType<typeof fetchSleeperLeague>> | null>();
  const weeks = new Map<string, WeekData>();
  const brackets = new Map<string, BracketMatch[]>();

  const leagueOf = async (id: string) => {
    if (!leagues.has(id)) leagues.set(id, await fetchSleeperLeague(id).catch(() => null));
    return leagues.get(id) ?? null;
  };
  const weekData = async (id: string, season: number, week: number, needClaims: boolean): Promise<WeekData> => {
    const key = `${id}|${season}|${week}`;
    let w = weeks.get(key);
    if (!w) {
      const league = await leagueOf(id);
      const scoring = league?.scoring_settings ?? {};
      const [matchups, stats] = await Promise.all([fetchMatchups(id, week), fetchWeekStats(season, week, true)]);
      const points = new Map<string, number>();
      for (const [pid, s] of stats) points.set(pid, statPoints(s.stats, scoring, s.position));
      for (const m of matchups) for (const [pid, pts] of Object.entries(m.players_points ?? {})) points.set(pid, pts);
      w = { matchups, stats: points, claims: null };
      weeks.set(key, w);
    }
    if (needClaims && !w.claims) {
      // Claims for a week's pickups process during that week or early the next.
      const txs = (await Promise.all([fetchTransactions(id, week, true), fetchTransactions(id, week + 1, true)])).flat();
      w.claims = new Map();
      for (const t of txs) {
        if (t.type !== "waiver" || t.status !== "complete") continue;
        for (const pid of Object.keys(t.adds ?? {})) if (!w.claims.has(pid)) w.claims.set(pid, t.settings?.waiver_bid ?? 0);
      }
    }
    return w;
  };
  const bracketOf = async (id: string) => {
    if (!brackets.has(id)) brackets.set(id, await fetchWinnersBracket(id).catch(() => []));
    return brackets.get(id)!;
  };

  const scored: LedgerRow[] = [];
  const stamp = now.toISOString();
  for (const row of rows) {
    const id = row.sleeper_league_id;
    if (row.tool === "playoff_odds" || row.tool === "title_odds") {
      // Sleeper can show a bracket from current standings before the regular
      // season ends, so wait until the playoffs have actually started.
      const playoffStart = (await leagueOf(id))?.settings?.playoff_week_start || 15;
      if (!weekDone(state, row.season, playoffStart - 1, now)) continue;
      const bracket = await bracketOf(id);
      const teams = new Set<number>();
      for (const m of bracket) for (const t of [m.t1, m.t2]) if (typeof t === "number") teams.add(t);
      if (row.tool === "playoff_odds" && teams.size) {
        scored.push({ ...row, happened: teams.has(Number(row.subject)), outcome: { playoffTeams: [...teams] }, scored_at: stamp });
      }
      const final = bracket.find((m) => m.p === 1 && typeof m.w === "number");
      if (row.tool === "title_odds" && final) {
        scored.push({ ...row, happened: final.w === Number(row.subject), outcome: { champion: final.w }, scored_at: stamp });
      }
      continue;
    }
    const needsNextWeek = row.tool === "faab_bid";
    if (!weekDone(state, row.season, row.week + (needsNextWeek ? 1 : 0), now)) continue;
    const w = await weekData(id, row.season, row.week, needsNextWeek);
    if (row.tool === "player_points" || row.tool === "waiver_add") {
      scored.push({ ...row, actual: r2(w.stats.get(row.subject) ?? 0), scored_at: stamp });
    } else if (row.tool === "matchup" || row.tool === "start_sit") {
      const mine = w.matchups.find((m) => String(m.roster_id) === row.subject);
      const opp = mine?.matchup_id ? w.matchups.find((m) => m.matchup_id === mine.matchup_id && m.roster_id !== mine.roster_id) : undefined;
      if (!mine || !opp || mine.points === null || opp.points === null) {
        scored.push({ ...row, outcome: { note: "no matchup found" }, scored_at: stamp });
        continue;
      }
      const outcome: Record<string, unknown> = { points: mine.points, opponentPoints: opp.points };
      if (row.tool === "start_sit") {
        const pts = (ids: unknown) => (Array.isArray(ids) ? r2(sum(ids.map((pid) => mine.players_points?.[String(pid)] ?? w.stats.get(String(pid)) ?? 0))) : null);
        const actualStarters = (mine.starters ?? []).filter((x) => x && x !== "0");
        outcome.recommendedPoints = pts(row.details.recommended);
        outcome.startedPoints = pts(actualStarters);
        outcome.followed = Array.isArray(row.details.recommended) && (row.details.recommended as string[]).every((pid) => actualStarters.includes(pid));
      }
      scored.push({ ...row, actual: mine.points, happened: mine.points === opp.points ? null : mine.points > opp.points, outcome, scored_at: stamp });
    } else if (row.tool === "faab_bid") {
      const bid = w.claims?.get(row.subject);
      const bids = (row.details.bids ?? {}) as Record<string, number>;
      scored.push({
        ...row,
        actual: bid ?? null,
        happened: bid === undefined ? null : bid < (bids["75"] ?? Infinity),
        outcome: { claimed: bid !== undefined, winningBid: bid ?? null },
        scored_at: stamp,
      });
    }
  }
  const saved = await upsertRows(client, scored, 15000);
  return { scored: saved, checked: rows.length };
}
