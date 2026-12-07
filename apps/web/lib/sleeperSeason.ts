// In-season Sleeper data: the current NFL week, weekly matchups and Sleeper's
// weekly player projections. All public endpoints, fetched fresh every time.

import { blendWeekPoints, currentFantasyWeek, projectionScale, scoreLine, scoringFromSleeper, type OurWeekProjection } from "@fantasy-labs/engine";
import { ourProjections } from "@fantasy-labs/engine/our-projections";
import { fetchEspnWeek } from "./espnWeekly";

export type NflState = { week: number; season: string; season_type: string; display_week?: number; season_start_date?: string | null };

/** The week the app works on: Sleeper's week, moved on as soon as Monday night's game is over. */
export function currentWeek(state: NflState, now: Date = new Date()): number {
  return currentFantasyWeek(state, now);
}

export async function fetchNflState(): Promise<NflState> {
  const res = await fetch("https://api.sleeper.app/v1/state/nfl", { cache: "no-store" });
  if (!res.ok) throw new Error("Could not load the current NFL week from Sleeper.");
  return res.json();
}

export type SleeperMatchup = {
  roster_id: number;
  matchup_id: number | null;
  starters: string[] | null;
  players: string[] | null;
  points: number | null;
  /** Actual points per player id (league scoring), filled in as games are played. */
  players_points?: Record<string, number> | null;
  starters_points?: number[] | null;
};

/** `past`: a finished season, which never changes, so it is cached for a day. */
export async function fetchMatchups(leagueId: string, week: number, past = false): Promise<SleeperMatchup[]> {
  const res = await fetch(`https://api.sleeper.app/v1/league/${leagueId}/matchups/${week}`, past ? { next: { revalidate: 86400 } } : { cache: "no-store" });
  if (!res.ok) return [];
  return res.json();
}

export type WeekProjection = {
  playerId: string;
  name: string;
  position: string;
  team: string | null;
  opponent: string | null;
  injuryStatus: string | null;
  stats: Record<string, number>;
  /** Our own projection for this player and week, when the bundled file covers this week (see attachOurWeek). */
  ours?: OurWeekProjection;
  /** ESPN's projected stat line (Sleeper's keys), for the same week we have ours (see attachEspnWeek). */
  espnStats?: Record<string, number>;
};

const POSITIONS = ["QB", "RB", "WR", "TE", "K", "DEF"];

/** Sleeper's projections for every fantasy player with a game this week, keyed by player id. */
export async function fetchWeekProjections(season: string | number, week: number, past = false): Promise<Map<string, WeekProjection>> {
  const query = POSITIONS.map((p) => `position[]=${p}`).join("&");
  const res = await fetch(
    `https://api.sleeper.com/projections/nfl/${season}/${week}?season_type=regular&${query}`,
    past ? { next: { revalidate: 86400 } } : { cache: "no-store" }
  );
  if (!res.ok) throw new Error("Could not load this week's projections from Sleeper.");
  type Raw = {
    player_id: string;
    team?: string | null;
    opponent?: string | null;
    stats?: Record<string, number>;
    player?: { first_name?: string; last_name?: string; position?: string; injury_status?: string | null };
  };
  const rows: Raw[] = await res.json();
  const out = new Map<string, WeekProjection>();
  for (const r of rows) {
    const position = r.player?.position ?? "";
    out.set(r.player_id, {
      playerId: r.player_id,
      name: position === "DEF" ? `${r.team ?? r.player_id} D/ST` : `${r.player?.first_name ?? ""} ${r.player?.last_name ?? ""}`.trim(),
      position,
      team: r.team ?? null,
      opponent: r.opponent ?? null,
      injuryStatus: r.player?.injury_status ?? null,
      stats: r.stats ?? {},
    });
  }
  attachOurWeek(out, season, week);
  // ESPN joins the blend only for the week our own number covers (the current week), as in the benchmark.
  if (!past && Number(season) === ourProjections.season && ourProjections.week?.week === week) {
    attachEspnWeek(out, await fetchEspnWeek(Number(season), week));
  }
  return out;
}

/** Adds ESPN's projected stat line to each player it covers (docs/backtests/beat-the-sites.md). */
export function attachEspnWeek(map: Map<string, WeekProjection>, espn: Map<string, Record<string, number>>): Map<string, WeekProjection> {
  for (const [pid, p] of map) {
    const st = espn.get(pid);
    if (st) p.espnStats = st;
  }
  return map;
}

/**
 * Adds our own weekly projection (packages/projections, rebuilt daily) to each
 * player, when the bundled file is for this season and week. projectedPoints
 * then blends it with Sleeper's (docs/backtests/weekly-projections.md).
 */
export function attachOurWeek(
  map: Map<string, WeekProjection>,
  season: string | number,
  week: number,
  file: { season: number; week: { week: number } | null; players: Record<string, { week?: OurWeekProjection }> } = ourProjections
): Map<string, WeekProjection> {
  if (Number(season) !== file.season || file.week?.week !== week) return map;
  for (const [pid, p] of map) {
    const ours = file.players[pid]?.week;
    if (ours) p.ours = ours;
  }
  return map;
}

/**
 * Projected fantasy points in this league's exact scoring: each projected
 * stat times the league's points for that stat (Sleeper uses the same keys in
 * both). Falls back to Sleeper's half-PPR total if the league has no scoring.
 */
export function projectedPoints(
  stats: Record<string, number>,
  scoring: Record<string, number> | null | undefined,
  position: string,
  ours?: OurWeekProjection | null,
  espnStats?: Record<string, number> | null
): number {
  const sleeper = sleeperProjectedPoints(stats, scoring, position);
  const espn = espnStats ? statPoints(espnStats, scoring, position) : null;
  if (!ours && espn === null) return sleeper;
  return blendWeekPoints(sleeper, ours ? ourWeekPointsFor(ours, scoring, position) : null, position, espn);
}

/** Sleeper's projection alone, in league scoring, with the fact-check correction. */
export function sleeperProjectedPoints(stats: Record<string, number>, scoring: Record<string, number> | null | undefined, position: string): number {
  const raw = statPoints(stats, scoring, position);
  const scale = projectionScale(position);
  return scale === 1 ? raw : Math.round(raw * scale * 100) / 100;
}

/** Our weekly projection alone, in league scoring. */
export function ourWeekPointsFor(ours: OurWeekProjection, scoring: Record<string, number> | null | undefined, position: string): number {
  const sc = scoring && Object.keys(scoring).length ? scoringFromSleeper(scoring) : scoringFromSleeper({ rec: 0.5 });
  return Math.round(scoreLine(ours.line, position, sc) * 100) / 100;
}

/**
 * Fantasy points from a stat line in this league's scoring, with no
 * correction: used for actual results and for Sleeper's raw projection.
 */
export function statPoints(
  stats: Record<string, number>,
  scoring: Record<string, number> | null | undefined,
  position: string
): number {
  // Kicker and defense scoring hinges on buckets (points allowed, FG distance)
  // that projections only give as totals, so use Sleeper's own total there.
  if (position === "K" || position === "DEF" || !scoring || Object.keys(scoring).length === 0) {
    return stats.pts_half_ppr ?? stats.pts_std ?? 0;
  }
  let total = 0;
  for (const [key, value] of Object.entries(stats)) {
    if (key === "pts_std" || key === "pts_ppr" || key === "pts_half_ppr" || key.includes("adp")) continue;
    // Team-defense and IDP stats belong to the D/ST or defenders, not this player.
    if (key.startsWith("def_") || key.startsWith("idp_")) continue;
    const per = scoring[key];
    if (typeof per === "number" && Number.isFinite(value)) total += value * per;
  }
  return Math.round(total * 100) / 100;
}

/** Statuses where a player won't play. Questionable and Doubtful still count, flagged. */
export const WILL_NOT_PLAY = new Set(["Out", "IR", "Sus", "PUP", "NA", "DNR", "COV"]);

export type SleeperTransaction = {
  type: string;
  status: string;
  leg?: number;
  roster_ids?: number[];
  adds: Record<string, number> | null;
  settings?: { waiver_bid?: number } | null;
};

/** One week's transactions. Past seasons never change, so they're cached for a day. */
export async function fetchTransactions(leagueId: string, week: number, past = false): Promise<SleeperTransaction[]> {
  const res = await fetch(
    `https://api.sleeper.app/v1/league/${leagueId}/transactions/${week}`,
    past ? { next: { revalidate: 86400 } } : { cache: "no-store" }
  );
  if (!res.ok) return [];
  return res.json();
}

/** Each player's projected rank at his position that week (1 = best), in this league's scoring. */
export function positionRanks(projections: Map<string, WeekProjection>, scoring: Record<string, number>): Map<string, number> {
  const byPos = new Map<string, { id: string; pts: number }[]>();
  for (const p of projections.values()) {
    const pts = projectedPoints(p.stats, scoring, p.position, p.ours, p.espnStats);
    if (!byPos.has(p.position)) byPos.set(p.position, []);
    byPos.get(p.position)!.push({ id: p.playerId, pts });
  }
  const ranks = new Map<string, number>();
  for (const list of byPos.values()) {
    list.sort((a, b) => b.pts - a.pts);
    list.forEach((x, i) => ranks.set(x.id, i + 1));
  }
  return ranks;
}

export type TradedPick = { season: string; round: number; roster_id: number; owner_id: number; previous_owner_id: number };

/** Every draft pick that has changed hands (current owner in owner_id; roster_id is the original team). */
export async function fetchTradedPicks(leagueId: string): Promise<TradedPick[]> {
  const res = await fetch(`https://api.sleeper.app/v1/league/${leagueId}/traded_picks`, { cache: "no-store" });
  if (!res.ok) return [];
  return res.json();
}

/**
 * What players actually did in a week (same shape as projections: stats keyed
 * like scoring_settings). Only players who have played appear with stats.
 */
export async function fetchWeekStats(season: string | number, week: number, past = false): Promise<Map<string, WeekProjection>> {
  const query = POSITIONS.map((p) => `position[]=${p}`).join("&");
  const res = await fetch(
    `https://api.sleeper.com/stats/nfl/${season}/${week}?season_type=regular&${query}`,
    past ? { next: { revalidate: 86400 } } : { cache: "no-store" }
  );
  if (!res.ok) return new Map();
  type Raw = { player_id: string; team?: string | null; opponent?: string | null; stats?: Record<string, number>; player?: { position?: string } };
  const rows: Raw[] = await res.json();
  const out = new Map<string, WeekProjection>();
  for (const r of rows) {
    if (!r.stats || Object.keys(r.stats).length === 0) continue;
    out.set(r.player_id, {
      playerId: r.player_id,
      name: "",
      position: r.player?.position ?? "",
      team: r.team ?? null,
      opponent: r.opponent ?? null,
      injuryStatus: null,
      stats: r.stats,
    });
  }
  return out;
}

export type BracketMatch = { r: number; m: number; t1: number | null | object; t2: number | null | object; w: number | null; l: number | null; p?: number | null };

/** The winners' playoff bracket (empty until Sleeper builds it at the end of the regular season). */
export async function fetchWinnersBracket(leagueId: string): Promise<BracketMatch[]> {
  const res = await fetch(`https://api.sleeper.app/v1/league/${leagueId}/winners_bracket`, { cache: "no-store" });
  if (!res.ok) return [];
  const data = await res.json();
  return Array.isArray(data) ? data : [];
}
