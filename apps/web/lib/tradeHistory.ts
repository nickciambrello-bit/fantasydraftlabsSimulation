// League trade history with hindsight: every completed trade in the last few
// seasons, what each side got, how many points the players each side got
// scored in its starting lineup afterwards (that season), and which player
// each traded pick turned into once it was used.

import { buildManagerNameLookup, fetchLeagueSeasonChain, fetchSleeperDraftPicks, fetchSleeperDrafts, fetchSleeperRosters, fetchSleeperUsers, type SleeperDraftPick } from "./sleeper";
import { fetchMatchups, fetchTransactions, type SleeperMatchup } from "./sleeperSeason";
import { fetchPlayerNames } from "./players";

export type RawTrade = {
  type: string;
  status: string;
  leg?: number;
  roster_ids?: number[];
  adds: Record<string, number> | null;
  draft_picks?: { season: string; round: number; roster_id: number; previous_owner_id: number; owner_id: number }[] | null;
};

export type HistorySide = {
  rosterId: number;
  team: string;
  players: { id: string; name: string; position: string; starterPoints: number }[];
  picks: { season: number; round: number; fromTeam: string; became: string | null }[];
  /** Points the players this side got scored in its starting lineup after the trade, rest of that season. */
  starterPoints: number;
};

export type HistoryTradeRow = { season: number; week: number; sides: HistorySide[]; summary: string };

/**
 * Builds one trade's row. `weeks` = that season's matchups by week (index 0 =
 * week 1); a received player counts for a team in the weeks he was in its
 * starting lineup, from the trade's week on. `pickBecame(season, round,
 * originalRosterId)` names the player taken with a pick, when known.
 */
export function summarizeTrade(
  t: RawTrade,
  season: number,
  weeks: SleeperMatchup[][],
  teamName: (rosterId: number) => string,
  player: (id: string) => { name: string; position: string },
  pickBecame: (season: number, round: number, rosterId: number) => string | null
): HistoryTradeRow {
  const week = t.leg ?? 0;
  const sides: HistorySide[] = (t.roster_ids ?? []).map((rid) => {
    const got = Object.entries(t.adds ?? {}).filter(([, r]) => r === rid).map(([id]) => id);
    const players = got.map((id) => {
      let pts = 0;
      weeks.forEach((ms, i) => {
        if (i + 1 < week) return;
        const m = ms.find((x) => x.roster_id === rid);
        if (m?.starters?.includes(id)) pts += m.players_points?.[id] ?? 0;
      });
      return { id, ...player(id), starterPoints: Math.round(pts * 10) / 10 };
    });
    const picks = (t.draft_picks ?? [])
      .filter((p) => p.owner_id === rid)
      .map((p) => ({ season: Number(p.season), round: p.round, fromTeam: teamName(p.roster_id), became: pickBecame(Number(p.season), p.round, p.roster_id) }));
    return { rosterId: rid, team: teamName(rid), players, picks, starterPoints: Math.round(players.reduce((s, p) => s + p.starterPoints, 0) * 10) / 10 };
  });
  const sorted = [...sides].sort((a, b) => b.starterPoints - a.starterPoints);
  const anyPicks = sides.some((s) => s.picks.length > 0);
  let summary: string;
  if (sides.length < 2) summary = "";
  else if (sorted[0].starterPoints - sorted[1].starterPoints < 10)
    summary = anyPicks ? "About even on points this season; the picks decide it." : "About even on points so far.";
  else summary = `${sorted[0].team} got ${Math.round(sorted[0].starterPoints - sorted[1].starterPoints)} more starter points out of it${anyPicks ? " this season; picks are the other half" : ""}.`;
  return { season, week, sides, summary };
}

/** Every completed trade in the last `seasons` seasons, newest first. */
export async function loadTradeHistory(sleeperLeagueId: string, seasons = 3): Promise<HistoryTradeRow[]> {
  const [chain, names] = await Promise.all([fetchLeagueSeasonChain(sleeperLeagueId, seasons + 1), fetchPlayerNames().catch(() => new Map())]);
  const player = (id: string) => names.get(id) ?? { name: id, position: "?" };

  // Drafts by season, to see what a traded pick turned into.
  const drafts = new Map<number, { picks: SleeperDraftPick[]; slotOf: Map<number, number> }>();
  await Promise.all(
    chain.map(async (l) => {
      const [list, picks] = await Promise.all([fetchSleeperDrafts(l.league_id).catch(() => []), fetchSleeperDraftPicks(l.league_id).catch(() => [] as SleeperDraftPick[])]);
      const draft = list[0] as { slot_to_roster_id?: Record<string, number> | null } | undefined;
      const slotOf = new Map<number, number>();
      for (const [slot, rid] of Object.entries(draft?.slot_to_roster_id ?? {})) slotOf.set(rid, Number(slot));
      drafts.set(Number(l.season), { picks, slotOf });
    })
  );
  const pickBecame = (season: number, round: number, rosterId: number) => {
    const d = drafts.get(season);
    const slot = d?.slotOf.get(rosterId);
    if (!d || slot === undefined) return null;
    const p = d.picks.find((x) => x.round === round && x.draft_slot === slot && !x.is_keeper);
    if (!p) return null;
    const m = p.metadata ?? {};
    return `${`${m.first_name ?? ""} ${m.last_name ?? ""}`.trim() || player(p.player_id).name}${m.position ? ` (${m.position})` : ""}`;
  };

  const rows: HistoryTradeRow[] = [];
  await Promise.all(
    chain.slice(0, seasons).map(async (l, idx) => {
      const past = idx > 0;
      const [users, rosters, txWeeks, matchupWeeks] = await Promise.all([
        fetchSleeperUsers(l.league_id).catch(() => []),
        fetchSleeperRosters(l.league_id).catch(() => []),
        Promise.all(Array.from({ length: 18 }, (_, i) => fetchTransactions(l.league_id, i + 1, past).catch(() => []))),
        Promise.all(Array.from({ length: 18 }, (_, i) => fetchMatchups(l.league_id, i + 1).catch(() => [] as SleeperMatchup[]))),
      ]);
      const lookup = buildManagerNameLookup(users, rosters);
      const teamName = (rid: number) => lookup[rid]?.name ?? `Team ${rid}`;
      txWeeks.forEach((tx, i) => {
        for (const t of tx as unknown as RawTrade[]) {
          if (t.type !== "trade" || t.status !== "complete" || !t.roster_ids?.length) continue;
          rows.push(summarizeTrade({ ...t, leg: t.leg ?? i + 1 }, Number(l.season), matchupWeeks, teamName, player, pickBecame));
        }
      });
    })
  );
  return rows.sort((a, b) => b.season - a.season || b.week - a.week);
}
