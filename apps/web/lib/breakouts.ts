// Breakout shortlist for draft prep: next season's mid-round RB/WR/TE (13th-48th
// at the position by Sleeper ADP; TE 13th-24th) with the profile clues that held
// up in 2020-2026 (engine draft/breakouts.ts). Data: Sleeper ADP and player
// database (team, years in the NFL, depth chart), nflverse draft picks (NFL
// round), our projections file (last season's team and games). Display only.

import { breakoutShortlist, type BreakoutCandidate, type BreakoutRow } from "@fantasy-labs/engine";
import { ourProjections } from "@fantasy-labs/engine/our-projections";
import { fetchSleeperLeague } from "@/lib/sleeper";
import { fetchDepthInfo } from "@/lib/players";
import { fetchNflState } from "@/lib/sleeperSeason";
import { adpKeyFor, fetchSeasonAdp } from "@/lib/draftReview";
import { upcomingDraftSeason } from "@/lib/breakoutTargets";

export { upcomingDraftSeason };


/** NFL draft round by gsis id, from nflverse's draft picks file. */
export function parseDraftRounds(csv: string): Map<string, number> {
  const lines = csv.split(/\r?\n/);
  const head = lines[0]?.split(",") ?? [];
  const ir = head.indexOf("round");
  const ig = head.indexOf("gsis_id");
  const out = new Map<string, number>();
  if (ir < 0 || ig < 0) return out;
  for (const line of lines.slice(1)) {
    const f = line.split(",");
    const round = Number(f[ir]);
    if (f[ig] && Number.isFinite(round)) out.set(f[ig], round);
  }
  return out;
}

async function fetchDraftRounds(): Promise<Map<string, number>> {
  try {
    const res = await fetch("https://github.com/nflverse/nflverse-data/releases/download/draft_picks/draft_picks.csv", { next: { revalidate: 86400 } });
    return res.ok ? parseDraftRounds(await res.text()) : new Map();
  } catch {
    return new Map();
  }
}

export type LoadedShortlist = { season: number; rows: BreakoutRow[]; adpSource: string };

export async function loadBreakoutShortlist(sleeperLeagueId: string, season = upcomingDraftSeason()): Promise<LoadedShortlist> {
  const league = await fetchSleeperLeague(sleeperLeagueId);
  const key = adpKeyFor(league);
  const [adp, info, rounds, state] = await Promise.all([fetchSeasonAdp(season, key).catch(() => ({}) as Record<string, number>), fetchDepthInfo(), fetchDraftRounds(), fetchNflState().catch(() => null)]);
  // Sleeper bumps years_exp when the new league year starts; before that, add the gap.
  const bump = state ? Math.max(0, season - Number(state.season)) : 0;
  const last = ourProjections.season === season - 1 ? ourProjections.players : {};
  const byPos = new Map<string, { id: string; adp: number }[]>();
  for (const [id, a] of Object.entries(adp)) {
    const p = info.get(id);
    if (!p) continue;
    if (!byPos.has(p.position)) byPos.set(p.position, []);
    byPos.get(p.position)!.push({ id, adp: a });
  }
  const candidates: BreakoutCandidate[] = [];
  for (const [position, list] of byPos) {
    list.sort((a, b) => a.adp - b.adp);
    list.forEach(({ id, adp: a }, i) => {
      const p = info.get(id)!;
      const ours = last[id];
      candidates.push({
        id,
        name: p.name,
        position,
        team: p.team,
        positionAdp: i + 1,
        adp: a,
        yearsExp: p.yearsExp === null ? null : p.yearsExp + bump,
        depthOrder: p.depthOrder,
        nflRound: ours?.gsis_id ? rounds.get(ours.gsis_id) ?? null : null,
        newTeam: Boolean(ours?.team && p.team && ours.team !== p.team),
        gamesLastSeason: ours?.last?.season === season - 1 && typeof ours.last.g_prev === "number" ? ours.last.g_prev : null,
      });
    });
  }
  return { season, rows: breakoutShortlist(candidates), adpSource: key };
}
