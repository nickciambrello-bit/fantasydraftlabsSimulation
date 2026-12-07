// Server side of Compare players (lib/compare.ts): fetches the season's weekly
// stat lines, this week's and the coming weeks' projections, and puts each
// player's comparison together. Used by the compare page and Claude's
// compare_players tool.

import { weekRange } from "@fantasy-labs/engine";
import { defenseVsPosition, playerSeason, teamTotals, type ComparePlayer, type WeekLine } from "./compare";
import { withLiveStatus, type InjuryInfo } from "./injuries";
import { fetchFantasyPlayers, fetchInjuryReport, fetchPlayerProfile } from "./players";
import { weekProjectionsCached } from "./playerCardServer";
import type { SleeperRoster } from "./sleeper";
import { fetchWeekStats, projectedPoints, WILL_NOT_PLAY, type WeekProjection } from "./sleeperSeason";

// Finished weeks barely change (stat corrections), so they're kept for 6 hours;
// last week for 30 minutes. About 0.8 MB a week.
const weekCache = new Map<string, { at: number; lines: Promise<Map<string, WeekLine>> }>();
function weekLines(season: number, week: number, recent: boolean): Promise<Map<string, WeekLine>> {
  const key = `${season}|${week}`;
  const hit = weekCache.get(key);
  if (hit && Date.now() - hit.at < (recent ? 30 : 360) * 60e3) return hit.lines;
  const lines = fetchWeekStats(season, week, !recent)
    .then((m) => new Map([...m].map(([id, p]) => [id, { team: p.team, opponent: p.opponent, position: p.position, stats: p.stats }] as const)))
    .catch((e) => {
      weekCache.delete(key);
      throw e;
    });
  weekCache.set(key, { at: Date.now(), lines });
  return lines;
}

/** Every finished week's stat lines this season (weeks 1 to beforeWeek - 1). */
export async function seasonLines(season: number, beforeWeek: number): Promise<Map<number, Map<string, WeekLine>>> {
  const weeks = Array.from({ length: Math.max(0, beforeWeek - 1) }, (_, i) => i + 1);
  const all = await Promise.all(weeks.map((w) => weekLines(season, w, w >= beforeWeek - 1).catch(() => new Map<string, WeekLine>())));
  return new Map(weeks.map((w, i) => [w, all[i]]));
}

/** League-scored projection as Lineup shows it (Out / IR = 0). */
function weekPoints(p: WeekProjection, scoring: Record<string, number>): number {
  const out = p.injuryStatus !== null && WILL_NOT_PLAY.has(p.injuryStatus);
  return out ? 0 : projectedPoints(p.stats, scoring, p.position, p.ours, p.espnStats);
}

export type LeagueContext = {
  season: number;
  week: number;
  lastWeek: number;
  scoring: Record<string, number>;
  rosters: SleeperRoster[];
  names: Record<number, { name: string }>;
  myRosterId: number | null;
};

function ownerLookup(ctx: LeagueContext) {
  const byPlayer = new Map<string, number>();
  for (const r of ctx.rosters) for (const pid of [...(r.players ?? []), ...(r.reserve ?? []), ...(r.taxi ?? [])]) byPlayer.set(pid, r.roster_id);
  return (id: string): ComparePlayer["owner"] => {
    const rid = byPlayer.get(id) ?? null;
    if (rid === null) return { label: "Free agent", rosterId: null, mine: false };
    return { label: ctx.names[rid]?.name ?? `Team ${rid}`, rosterId: rid, mine: rid === ctx.myRosterId };
  };
}

function rosWeeks(ctx: LeagueContext) {
  return Array.from({ length: ctx.lastWeek - ctx.week + 1 }, (_, i) => ctx.week + i);
}

/** Side-by-side data for these players (unknown ids are skipped). */
export async function loadComparison(ids: string[], ctx: LeagueContext): Promise<ComparePlayer[]> {
  if (!ids.length) return [];
  const futureWeeks = rosWeeks(ctx);
  const [lines, projections, report, profiles] = await Promise.all([
    seasonLines(ctx.season, ctx.week),
    Promise.all(futureWeeks.map((w) => weekProjectionsCached(ctx.season, w).catch(() => new Map<string, WeekProjection>()))),
    fetchInjuryReport(ctx.season).catch(() => new Map<string, InjuryInfo>()),
    Promise.all(ids.map((id) => fetchPlayerProfile(id).catch(() => null))),
  ]);
  const totals = teamTotals(lines);
  const defense = defenseVsPosition(lines);
  const owner = ownerLookup(ctx);
  const out: ComparePlayer[] = [];
  ids.forEach((id, i) => {
    const info = profiles[i];
    if (!info) return;
    const { profile } = info;
    const position = profile.position;
    const { games, windows } = playerSeason(id, position, lines, totals, ctx.scoring, ctx.week);
    const now = projections[0]?.get(id);
    const ros = futureWeeks.map((w, k) => {
      const p = projections[k]?.get(id);
      const opp = p?.opponent ?? null;
      return {
        week: w,
        opponent: opp,
        projection: p && opp ? Math.round(weekPoints(p, ctx.scoring) * 10) / 10 : 0,
        matchup: opp ? defense.get(opp)?.[position] ?? null : null,
      };
    });
    let thisWeek: ComparePlayer["thisWeek"] = null;
    if (now?.opponent) {
      const projection = weekPoints(now, ctx.scoring);
      const range = weekRange(projection, position);
      thisWeek = { week: ctx.week, opponent: now.opponent, projection: Math.round(projection * 10) / 10, floor: range?.floor ?? null, ceiling: range?.ceiling ?? null };
    }
    out.push({
      id,
      name: profile.name,
      position,
      team: profile.team,
      age: profile.age,
      injury: withLiveStatus(report.get(id), now ? now.injuryStatus : undefined),
      owner: owner(id),
      windows,
      games,
      thisWeek,
      ros,
    });
  });
  return out;
}

export type CompareCandidate = { id: string; name: string; position: string; team: string | null; owner: string; mine: boolean; rosterId: number | null; proj: number };

/**
 * Players you can add: everyone on a roster in this league plus every
 * fantasy-relevant free agent (projected this week, or in Sleeper's top ~400),
 * your team first, then by this week's projection.
 */
export async function loadCandidates(ctx: LeagueContext): Promise<CompareCandidate[]> {
  const rostered = new Set(ctx.rosters.flatMap((r) => [...(r.players ?? []), ...(r.reserve ?? []), ...(r.taxi ?? [])]));
  const [players, projections] = await Promise.all([
    fetchFantasyPlayers(rostered),
    weekProjectionsCached(ctx.season, ctx.week).catch(() => new Map<string, WeekProjection>()),
  ]);
  const owner = ownerLookup(ctx);
  const list: CompareCandidate[] = [];
  for (const p of players) {
    const wp = projections.get(p.id);
    const proj = wp ? weekPoints(wp, ctx.scoring) : 0;
    const relevant = rostered.has(p.id) || proj >= 1 || (p.searchRank !== null && p.searchRank <= 400) || p.position === "DEF";
    if (!relevant) continue;
    const o = owner(p.id);
    list.push({ id: p.id, name: p.name, position: p.position, team: p.team, owner: o.label, mine: o.mine, rosterId: o.rosterId, proj: Math.round(proj * 10) / 10 });
  }
  return list.sort((a, b) => Number(b.mine) - Number(a.mine) || b.proj - a.proj || a.name.localeCompare(b.name));
}
