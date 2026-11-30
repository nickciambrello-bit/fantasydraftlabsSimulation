// In-season Sleeper data: the current NFL week, weekly matchups and Sleeper's
// weekly player projections. All public endpoints, fetched fresh every time.

export type NflState = { week: number; season: string; season_type: string; display_week?: number };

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
};

export async function fetchMatchups(leagueId: string, week: number): Promise<SleeperMatchup[]> {
  const res = await fetch(`https://api.sleeper.app/v1/league/${leagueId}/matchups/${week}`, { cache: "no-store" });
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
  return out;
}

/**
 * Projected fantasy points in this league's exact scoring: each projected
 * stat times the league's points for that stat (Sleeper uses the same keys in
 * both). Falls back to Sleeper's half-PPR total if the league has no scoring.
 */
export function projectedPoints(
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
    const pts = projectedPoints(p.stats, scoring, p.position);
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
