// The scheduled snapshot: once a day, for every connected league, save what
// the app predicts for every team this week (matchup win chances, the
// start/sit lineup, every rostered player's projection, playoff and title
// odds). This is the clean test: the same calls for every team, every week,
// whether or not anyone opened the app.
//
// Timing (all from the NFL calendar, see engine calendar.ts):
//  - matchup, playoff and title odds: updated until Thursday's first kickoff,
//    then frozen for the week;
//  - player projections: updated until that player's game has started;
//  - start/sit: updated until Sunday's early games.

import {
  bestProjectedLineup,
  simulateMatchup,
  simulateRestOfSeason,
  startSitAdvice,
  weekLockTime,
  type WeeklyPlayer,
} from "@fantasy-labs/engine";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchSavedRules } from "@/lib/leagueRules";
import { buildManagerNameLookup, fetchSleeperLeague, fetchSleeperRosters, fetchSleeperUsers } from "../sleeper";
import { loadSeasonModel } from "../seasonModel";
import {
  currentWeek,
  fetchMatchups,
  fetchNflState,
  fetchWeekProjections,
  fetchWeekStats,
  projectedPoints,
  WILL_NOT_PLAY,
  type WeekProjection,
} from "../sleeperSeason";
import { toRow, upsertRows, weeklyKey, type LedgerRow, type Prediction } from "./log";

const HOUR = 3_600_000;

export function weeklyPlayer(id: string, proj: WeekProjection | undefined, scoring: Record<string, number>): WeeklyPlayer & { name: string } {
  if (!proj) return { id, name: id, position: "?", projection: 0 };
  const out = proj.injuryStatus !== null && WILL_NOT_PLAY.has(proj.injuryStatus);
  return { id, name: proj.name || id, position: proj.position, projection: out ? 0 : projectedPoints(proj.stats, scoring, proj.position, proj.ours, proj.espnStats) };
}

export type SnapshotResult = { league: string; week: number | null; saved: number; skipped?: string };

export async function snapshotLeague(admin: SupabaseClient, sleeperLeagueId: string, now = new Date()): Promise<SnapshotResult> {
  const [state, league, rosters, users] = await Promise.all([
    fetchNflState(),
    fetchSleeperLeague(sleeperLeagueId),
    fetchSleeperRosters(sleeperLeagueId),
    fetchSleeperUsers(sleeperLeagueId),
  ]);
  if (state.season_type !== "regular") return { league: sleeperLeagueId, week: null, saved: 0, skipped: "not regular season" };
  if (String(league.season) !== String(state.season)) return { league: sleeperLeagueId, week: null, saved: 0, skipped: "past season" };
  const week = currentWeek(state, now);
  const settings = league.settings ?? {};
  const playoffStart = settings.playoff_week_start || 15;
  const lastWeek = playoffStart + Math.ceil(Math.log2(Math.max(2, settings.playoff_teams || 6))) - 1;
  if (week > lastWeek) return { league: sleeperLeagueId, week, saved: 0, skipped: "season over" };

  const season = Number(state.season);
  const lock = weekLockTime(state, week)?.getTime() ?? Infinity;
  const beforeLock = now.getTime() < lock;
  // Sunday 17:00 UTC: early Sunday games (and London games) have started by then.
  const sundayLock = lock + 3 * 24 * HOUR + HOUR;
  const names = buildManagerNameLookup(users, rosters);
  const scoring = league.scoring_settings ?? {};
  const slots = league.roster_positions ?? [];

  const [matchups, projections, played] = await Promise.all([
    fetchMatchups(sleeperLeagueId, week),
    fetchWeekProjections(state.season, week),
    beforeLock ? Promise.resolve(new Map<string, WeekProjection>()) : fetchWeekStats(state.season, week),
  ]);
  const preds: Prediction[] = [];
  const base = { sleeperLeagueId, season, week };

  // Every rostered player's projection, until his game starts.
  for (const m of matchups) {
    for (const pid of m.players ?? []) {
      if (played.has(pid)) continue;
      const p = weeklyPlayer(pid, projections.get(pid), scoring);
      if (p.projection <= 0) continue;
      const proj = projections.get(pid);
      preds.push({
        ...base,
        tool: "player_points",
        subject: pid,
        label: p.name,
        expected: p.projection,
        details: { position: p.position, rosterId: m.roster_id, starter: (m.starters ?? []).includes(pid), status: proj?.injuryStatus ?? null, nflTeam: proj?.team ?? null },
      });
    }
  }

  // Matchups and start/sit for every team.
  const byMatchup = new Map<number, typeof matchups>();
  for (const m of matchups) if (m.matchup_id) byMatchup.set(m.matchup_id, [...(byMatchup.get(m.matchup_id) ?? []), m]);
  for (const pair of byMatchup.values()) {
    if (pair.length !== 2) continue;
    const lineup = (m: (typeof pair)[number]) => {
      const roster = (m.players ?? []).map((pid) => weeklyPlayer(pid, projections.get(pid), scoring));
      const set = (m.starters ?? []).filter((x) => x && x !== "0");
      const starters = set.length ? roster.filter((p) => set.includes(p.id)) : bestProjectedLineup(roster, slots).flatMap((s) => (s.player ? [s.player] : []));
      return { roster, set, starters };
    };
    const [a, b] = pair.map(lineup);
    if (beforeLock) {
      const result = simulateMatchup(a.starters, b.starters, { sims: 6000, seed: `${sleeperLeagueId}|${week}|ledger` });
      for (const [i, m] of pair.entries()) {
        const other = pair[1 - i];
        const winPct = i === 0 ? result.winPct : 100 - result.winPct;
        preds.push({
          ...base,
          tool: "matchup",
          subject: String(m.roster_id),
          label: `${names[m.roster_id]?.name ?? m.roster_id} vs ${names[other.roster_id]?.name ?? other.roster_id}`,
          prob: winPct / 100,
          expected: i === 0 ? result.myMean : result.oppMean,
          details: { opponent: other.roster_id, opponentExpected: i === 0 ? result.oppMean : result.myMean, lineupSet: (i === 0 ? a : b).set.length > 0 },
        });
      }
    }
    if (now.getTime() < sundayLock) {
      for (const [i, m] of pair.entries()) {
        const me = i === 0 ? a : b;
        const opp = i === 0 ? b : a;
        // Players whose game is over can't be moved in or out any more.
        const roster = me.roster.filter((p) => !played.has(p.id) || me.set.includes(p.id));
        const advice = startSitAdvice(roster, slots, opp.starters, { sims: 3000, seed: `${sleeperLeagueId}|${week}|ledger-ss` });
        const recommended = advice.lineup.flatMap((s) => (s.player ? [s.player.id] : []));
        preds.push({
          ...base,
          tool: "start_sit",
          subject: String(m.roster_id),
          label: names[m.roster_id]?.name ?? String(m.roster_id),
          prob: advice.winPct / 100,
          expected: advice.myMean,
          details: { recommended, set: me.set, opponent: pair[1 - i].roster_id, changes: advice.changes.length },
        });
      }
    }
  }

  // Playoff and title odds, once a week before kickoff, during the regular season.
  if (beforeLock && week < playoffStart) {
    const { data: row } = await admin.from("leagues").select("id").eq("sleeper_league_id", sleeperLeagueId).limit(1).maybeSingle();
    const savedRules = row ? await fetchSavedRules(admin, row.id) : null;
    const model = await loadSeasonModel(sleeperLeagueId, `${sleeperLeagueId}|${week}|ledger`, savedRules);
    if (model.inSeason) {
      for (const o of simulateRestOfSeason(model.teams, model.simOptions)) {
        const label = names[Number(o.id)]?.name ?? o.id;
        preds.push({ ...base, tool: "playoff_odds", subject: o.id, label, prob: o.playoffPct / 100, details: { meanWins: o.meanWins } });
        preds.push({ ...base, tool: "title_odds", subject: o.id, label, prob: o.champPct / 100 });
      }
    }
  }

  const rows: LedgerRow[] = preds.map((p) => toRow(null, "schedule", p, weeklyKey(p)));
  const saved = await upsertRows(admin, rows, 15000);
  return { league: sleeperLeagueId, week, saved };
}
