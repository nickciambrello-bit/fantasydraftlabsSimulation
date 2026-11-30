// Shared rest-of-season model for the in-season and keeper tools: loads the
// league from Sleeper, builds the remaining regular-season weeks (real
// schedule) and playoff weeks from Sleeper's weekly projections, and knows
// the league's keeper and draft-order rules.

import {
  adpRoundForValue,
  keeperSurplus,
  expectedPickValue,
  royalRumbleLottery,
  type LeagueTeam,
  type RestOfSeasonOptions,
  type SimWeek,
} from "@fantasy-labs/engine";
import { buildManagerNameLookup, fetchSleeperDraftPicks, fetchSleeperLeague, fetchSleeperRosters, fetchSleeperUsers } from "./sleeper";
import { fetchMatchups, fetchNflState, fetchWeekProjections, projectedPoints, WILL_NOT_PLAY, type WeekProjection } from "./sleeperSeason";

/** Season points of a late-round/waiver player (half PPR), the zero line for next-season value. */
export const REPLACEMENT_SEASON_POINTS = 100;

const lotteries = new Map<number, number[][]>();
/** JandO's Royal Rumble draft lottery for a league of `teams` (12 teams + 3 random wrestlers). */
export function rumbleLottery(teams: number): number[][] {
  if (!lotteries.has(teams)) lotteries.set(teams, royalRumbleLottery(teams, 3, { rumbles: 20000, seed: "jando" }));
  return lotteries.get(teams)!;
}

/** Projected next-season points above replacement: average projected week x 17, minus replacement. */
export function nextSeasonValue(weeks: SimWeek[], playerId: string): number {
  const weekly = weeks.map((w) => w.projections.get(playerId) ?? 0).filter((v) => v > 0);
  if (!weekly.length) return 0;
  return Math.max(0, (weekly.reduce((a, b) => a + b, 0) / weekly.length) * 17 - REPLACEMENT_SEASON_POINTS);
}

/** Keeper cost round: the round he was drafted in this year; undrafted, his ADP round next year + 2. */
export function keeperCostRound(draftedRound: number | undefined, value: number, draftRounds: number): number {
  return draftedRound ?? Math.min(draftRounds, adpRoundForValue(value, draftRounds) + 2);
}

export type KeeperOption = { playerId: string; value: number; costRound: number; cost: number; surplus: number };

export async function loadSeasonModel(sleeperLeagueId: string, seed: string) {
  const [state, sleeperLeague, rosters, users, draftPicks] = await Promise.all([
    fetchNflState(),
    fetchSleeperLeague(sleeperLeagueId),
    fetchSleeperRosters(sleeperLeagueId),
    fetchSleeperUsers(sleeperLeagueId),
    fetchSleeperDraftPicks(sleeperLeagueId).catch(() => []),
  ]);
  const names = buildManagerNameLookup(users, rosters);
  const settings = sleeperLeague.settings ?? {};
  const slots = sleeperLeague.roster_positions ?? [];
  const scoring = sleeperLeague.scoring_settings ?? {};
  const week = Math.max(1, state.display_week || state.week || 1);

  const playoffStart = settings.playoff_week_start || 15;
  const playoffTeams = settings.playoff_teams || 6;
  const rounds = Math.ceil(Math.log2(Math.max(2, playoffTeams)));
  const inSeason = state.season_type === "regular" && week <= playoffStart + rounds - 1;
  const regularNumbers = inSeason ? Array.from({ length: Math.max(0, playoffStart - week) }, (_, i) => week + i) : [];
  const playoffNumbers = inSeason ? Array.from({ length: rounds }, (_, i) => playoffStart + i).filter((w) => w >= week) : [];
  const allNumbers = [...regularNumbers, ...playoffNumbers];

  const [projectionMaps, matchupLists] = await Promise.all([
    Promise.all(allNumbers.map((w) => fetchWeekProjections(state.season, w))),
    Promise.all(regularNumbers.map((w) => fetchMatchups(sleeperLeagueId, w))),
  ]);
  const info = new Map<string, WeekProjection>();
  for (const map of projectionMaps) for (const [id, p] of map) if (!info.has(id)) info.set(id, p);
  const toWeek = (w: number, i: number, matchups: [string, string][]): SimWeek => ({
    week: w,
    matchups,
    projections: new Map(
      [...projectionMaps[i].values()].map((p) => [
        p.playerId,
        p.injuryStatus && WILL_NOT_PLAY.has(p.injuryStatus) ? 0 : projectedPoints(p.stats, scoring, p.position),
      ])
    ),
  });
  const regularWeeks = regularNumbers.map((w, i) => {
    const byMatchup = new Map<number, string[]>();
    for (const m of matchupLists[i]) {
      if (!m.matchup_id) continue;
      byMatchup.set(m.matchup_id, [...(byMatchup.get(m.matchup_id) ?? []), String(m.roster_id)]);
    }
    const pairs = [...byMatchup.values()].filter((p) => p.length === 2).map((p) => [p[0], p[1]] as [string, string]);
    return toWeek(w, i, pairs);
  });
  const playoffWeeks = playoffNumbers.map((w, j) => toWeek(w, regularNumbers.length + j, []));

  const teams: LeagueTeam[] = rosters.map((r) => {
    const reserve = new Set([...(r.reserve ?? []), ...(r.taxi ?? [])]);
    return {
      id: String(r.roster_id),
      players: (r.players ?? []).filter((id) => !reserve.has(id)).map((id) => ({ id, position: info.get(id)?.position ?? "?" })),
      wins: r.settings.wins ?? 0,
      losses: r.settings.losses ?? 0,
      ties: r.settings.ties ?? 0,
      pointsFor: (r.settings.fpts ?? 0) + (r.settings.fpts_decimal ?? 0) / 100,
    };
  });

  const simOptions: RestOfSeasonOptions = {
    slots,
    playoffTeams,
    regularWeeks,
    playoffWeeks,
    sims: 3000,
    seed,
    draftOrder: "loser-bracket",
    lottery: rumbleLottery(rosters.length),
  };

  const keepers = settings.max_keepers ?? 0;
  const draftRounds = Math.min(20, slots.filter((s) => s !== "IR" && s !== "TAXI").length);
  const keptThisYear = new Set(draftPicks.filter((p) => p.is_keeper).map((p) => p.player_id));
  const draftedRound = new Map(draftPicks.map((p) => [p.player_id, p.round]));
  const allWeeks = [...regularWeeks, ...playoffWeeks];

  /** Every keeper option on a team, best surplus first. Players kept this year are left out. */
  const keeperOptions = (team: LeagueTeam, slotOdds: number[]): KeeperOption[] =>
    team.players
      .filter((p) => !keptThisYear.has(p.id))
      .map((p) => {
        const value = nextSeasonValue(allWeeks, p.id);
        const costRound = keeperCostRound(draftedRound.get(p.id), value, draftRounds);
        const cost = expectedPickValue(slotOdds, costRound, keepers);
        return { playerId: p.id, value, costRound, cost, surplus: keeperSurplus(value, cost) };
      })
      .sort((a, b) => b.surplus - a.surplus || b.value - a.value);

  return {
    state,
    sleeperLeague,
    rosters,
    users,
    names,
    settings,
    slots,
    scoring,
    week,
    inSeason,
    info,
    regularWeeks,
    playoffWeeks,
    teams,
    simOptions,
    keepers,
    draftRounds,
    keptThisYear,
    draftedRound,
    draftSeason: Number(state.season) + 1,
    keeperOptions,
  };
}

export type SeasonModel = Awaited<ReturnType<typeof loadSeasonModel>>;

export type KeeperRankingItem = KeeperOption & {
  rosterId: number;
  name: string;
  position: string;
  team: string | null;
  undrafted: boolean;
  /** The round he's worth by projected value (roughly where he'd go in the draft). */
  valueRound: number;
  /** Expected overall pick the keeper uses, from the team's slot odds (null if the team doesn't own that round). */
  costPick: number | null;
  ownsPick: boolean;
  band: string;
  reason: string;
};

export function keeperBand(surplus: number): string {
  if (surplus >= 60) return "Elite value";
  if (surplus >= 35) return "Strong value";
  if (surplus >= 15) return "Useful discount";
  if (surplus > 0) return "Small edge";
  return "Below market";
}

/**
 * Every team's keeper options, ranked, in the shape of the original app's
 * Keeper Rankings. `slotOdds` per roster id (from simulateRestOfSeason);
 * `ownsRound(rosterId, round)` says whether the team still has its own pick
 * in that round of next year's draft.
 */
export function buildKeeperRankings(
  model: SeasonModel,
  slotOddsFor: (rosterId: number) => number[],
  ownsRound: (rosterId: number, round: number) => boolean
): Map<number, KeeperRankingItem[]> {
  const n = model.rosters.length;
  const out = new Map<number, KeeperRankingItem[]>();
  for (const team of model.teams) {
    const rosterId = Number(team.id);
    const odds = slotOddsFor(rosterId);
    const slot = odds.reduce((s, p, i) => s + p * (i + 1), 0);
    const items = model.keeperOptions(team, odds).map((o) => {
      const p = model.info.get(o.playerId);
      const ownsPick = ownsRound(rosterId, o.costRound);
      const inRound = o.costRound % 2 === 1 ? slot : n + 1 - slot;
      const costPick = ownsPick ? (o.costRound - 1) * n + inRound : null;
      const valueRound = adpRoundForValue(o.value, model.draftRounds);
      const surplus = ownsPick ? o.surplus : 0;
      const reason = !ownsPick
        ? `This team doesn't own its round ${o.costRound} pick next year, so it would need that pick back to keep him.`
        : surplus >= 35
          ? `Projects like a round ${valueRound} player but only costs a round ${o.costRound} pick, a big edge in draft capital.`
          : surplus > 0
            ? `Worth a bit more than the round ${o.costRound} pick he costs (he projects like a round ${valueRound} player).`
            : `The round ${o.costRound} pick is probably worth more than keeping him.`;
      return {
        ...o,
        surplus,
        rosterId,
        name: p?.name ?? o.playerId,
        position: p?.position ?? "?",
        team: p?.team ?? null,
        undrafted: !model.draftedRound.has(o.playerId),
        valueRound,
        costPick,
        ownsPick,
        band: ownsPick ? keeperBand(surplus) : "Pick missing",
        reason,
      };
    });
    items.sort((a, b) => b.surplus - a.surplus || b.value - a.value);
    out.set(rosterId, items);
  }
  return out;
}
