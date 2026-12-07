// Live injury status for the public rankings (Sleeper's weekly projections feed carries each player's current status).
// Returns an empty map on any failure, so the rankings still show (without the live check).
import { fetchWeekProjections } from "@/lib/sleeperSeason";

export async function fetchLiveStatus(season: number, week: number): Promise<Map<string, string | null>> {
  try {
    const m = await fetchWeekProjections(season, week);
    return new Map([...m].map(([id, p]) => [id, p.injuryStatus]));
  } catch {
    return new Map();
  }
}
