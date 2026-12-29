// Last draft's steals and busts, loaded from Sleeper: the league's most recent
// finished (or in-progress) season, its draft, Sleeper's ADP for that season
// and every player's weekly points in the league's scoring. The ranking math
// is in the engine (draft/draftReview.ts); this file only gathers the data.
// Feeds the Draft > Prep > "Last draft review" page and the draft_review tool.

import { lineupFromRosterPositions, reviewDraft, type DraftReview, type ReviewPlayer } from "@fantasy-labs/engine";
import { buildManagerNameLookup, fetchSleeperDraftPicks, fetchSleeperLeague, fetchSleeperRosters, fetchSleeperUsers, type SleeperLeague } from "@/lib/sleeper";
import { fetchWeekStats, statPoints } from "@/lib/sleeperSeason";
import { fetchPlayerNames } from "@/lib/players";

const POSITIONS = ["QB", "RB", "WR", "TE", "K", "DEF"];
/** NFL weeks that count: the fantasy regular season plus playoffs. */
const LAST_WEEK = 17;

export type LoadedDraftReview = DraftReview & {
  season: number;
  /** True while that season is still being played (numbers are "so far"). */
  inProgress: boolean;
  weeksCounted: number;
  adpSource: string;
  undraftedNames: Record<string, string>;
};

/** Which Sleeper ADP column fits the league's scoring. */
export function adpKeyFor(league: Pick<SleeperLeague, "scoring_settings" | "roster_positions">): string {
  const sf = league.roster_positions.includes("SUPER_FLEX") || league.roster_positions.filter((s) => s === "QB").length > 1;
  if (sf) return "adp_2qb";
  const rec = league.scoring_settings?.rec ?? 0;
  return rec >= 1 ? "adp_ppr" : rec > 0 ? "adp_half_ppr" : "adp_std";
}

export async function fetchSeasonAdp(season: number, key: string): Promise<Record<string, number>> {
  const q = POSITIONS.map((p) => `position[]=${p}`).join("&");
  const res = await fetch(`https://api.sleeper.com/projections/nfl/${season}?season_type=regular&${q}`, { next: { revalidate: 86400 } });
  if (!res.ok) throw new Error("Could not load Sleeper's ADP for that season.");
  const rows = (await res.json()) as { player_id: string; stats?: Record<string, number> }[];
  const pick = (k: string) => {
    const out: Record<string, number> = {};
    for (const r of rows) {
      const a = r.stats?.[k];
      if (typeof a === "number" && a < 999) out[r.player_id] = a;
    }
    return out;
  };
  const adp = pick(key);
  return Object.keys(adp).length >= 150 ? adp : pick("adp_half_ppr");
}

/** The newest season in the league's history that has a finished draft and games played. */
async function reviewSeason(sleeperLeagueId: string): Promise<{ league: SleeperLeague; inProgress: boolean } | null> {
  let id: string | null = sleeperLeagueId;
  for (let i = 0; id && i < 3; i++) {
    const league: SleeperLeague & { previous_league_id?: string | null } = await fetchSleeperLeague(id);
    if (league.status === "complete" || league.status === "post_season") return { league, inProgress: false };
    if (league.status === "in_season") return { league, inProgress: true };
    id = league.previous_league_id || null;
  }
  return null;
}

export async function loadDraftReview(sleeperLeagueId: string, threshold = 12): Promise<LoadedDraftReview | null> {
  const found = await reviewSeason(sleeperLeagueId);
  if (!found) return null;
  const { league, inProgress } = found;
  const season = Number(league.season);
  const [picks, users, rosters, weekly, names] = await Promise.all([
    fetchSleeperDraftPicks(league.league_id),
    fetchSleeperUsers(league.league_id),
    fetchSleeperRosters(league.league_id),
    Promise.all(Array.from({ length: LAST_WEEK }, (_, i) => fetchWeekStats(season, i + 1, !inProgress))),
    fetchPlayerNames(),
  ]);
  if (picks.length === 0) return null;
  const adpSource = adpKeyFor(league);
  const adp = await fetchSeasonAdp(season, adpSource);
  const teamNames = buildManagerNameLookup(users, rosters);

  const players: Record<string, ReviewPlayer> = {};
  let weeksCounted = 0;
  for (const week of weekly) {
    if (week.size === 0) continue;
    weeksCounted += 1;
    for (const [id, line] of week) {
      const position = line.position || names.get(id)?.position || "";
      if (!POSITIONS.includes(position)) continue;
      const pts = statPoints(line.stats, league.scoring_settings, position);
      const p = (players[id] ??= { position, points: 0, games: 0 });
      p.points += pts;
      if (line.stats.gp || line.stats.gms_active || pts !== 0) p.games += 1;
    }
  }
  // Players with an ADP who never played still count (as zero points).
  for (const id of Object.keys(adp)) {
    const pos = names.get(id)?.position;
    if (!players[id] && pos && POSITIONS.includes(pos)) players[id] = { position: pos, points: 0, games: 0 };
  }

  const review = reviewDraft({
    picks: picks.map((p) => {
      const meta = p.metadata as typeof p.metadata & { years_exp?: string };
      const position = meta.position ?? names.get(p.player_id)?.position ?? "";
      return {
        playerId: p.player_id,
        name: position === "DEF" ? `${meta.team ?? p.player_id} D/ST` : `${meta.first_name ?? ""} ${meta.last_name ?? ""}`.trim() || names.get(p.player_id)?.name || p.player_id,
        position,
        pickNo: p.pick_no,
        round: p.round,
        keeper: Boolean(p.is_keeper),
        team: teamNames[p.roster_id]?.name ?? `Team ${p.roster_id}`,
        rookie: meta.years_exp === "0",
      };
    }),
    adp,
    players,
    teams: league.total_rosters,
    lineup: lineupFromRosterPositions(league.roster_positions),
    weeks: weeksCounted,
    threshold,
  });
  const undraftedNames = Object.fromEntries(review.undrafted.map((u) => [u.playerId, names.get(u.playerId)?.name ?? u.playerId]));
  return { ...review, season, inProgress, weeksCounted, adpSource, undraftedNames };
}
