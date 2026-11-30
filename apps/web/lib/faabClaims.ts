import type { FaabClaim } from "@fantasy-labs/engine";
import { fetchLeagueSeasonChain, fetchSleeperLeague } from "./sleeper";
import { fetchTransactions, fetchWeekProjections, positionRanks, type WeekProjection } from "./sleeperSeason";

// Waiver claims (won and lost) from this season and up to two before it, with
// each player's position and projected position rank the week of the claim.
export async function loadClaims(
  leagueId: string,
  currentWeek: number,
  currentBudget: number,
  scoring: Record<string, number>
): Promise<FaabClaim[]> {
  const chain = await fetchLeagueSeasonChain(leagueId, 3).catch(() => []);
  const perSeason = await Promise.all(
    chain.map(async (s, index) => {
      const past = index > 0;
      const budget = past
        ? ((await fetchSleeperLeague(s.league_id).catch(() => null))?.settings?.waiver_budget ?? currentBudget)
        : currentBudget;
      const lastWeek = past ? 18 : currentWeek;
      const weeks = await Promise.all(
        Array.from({ length: lastWeek }, (_, i) => fetchTransactions(s.league_id, i + 1, past).catch(() => []))
      );
      const claimWeeks = weeks.map((txs, i) => ({
        week: i + 1,
        txs: txs.filter((t) => t.type === "waiver" && (t.status === "complete" || t.status === "failed") && t.adds),
      }));
      // Projections for each claim week and the week after (for players on bye).
      const needed = new Set<number>();
      for (const w of claimWeeks) if (w.txs.length) needed.add(w.week).add(w.week + 1);
      const projections = new Map<number, Map<string, WeekProjection>>();
      await Promise.all(
        [...needed].map(async (w) => {
          const map = await fetchWeekProjections(s.season, w, past || w < currentWeek).catch(() => null);
          if (map) projections.set(w, map);
        })
      );
      const ranks = new Map<number, Map<string, number>>();
      for (const [w, map] of projections) ranks.set(w, positionRanks(map, scoring));

      const claims: FaabClaim[] = [];
      for (const { week, txs } of claimWeeks) {
        for (const t of txs) {
          for (const playerId of Object.keys(t.adds ?? {})) {
            const p = projections.get(week)?.get(playerId) ?? projections.get(week + 1)?.get(playerId);
            claims.push({
              season: Number(s.season),
              week,
              playerId,
              name: p?.name,
              position: p?.position ?? "?",
              posRank: ranks.get(week)?.get(playerId) ?? ranks.get(week + 1)?.get(playerId) ?? null,
              bid: t.settings?.waiver_bid ?? 0,
              budget,
              won: t.status === "complete",
            });
          }
        }
      }
      return claims;
    })
  );
  return perSeason.flat();
}
