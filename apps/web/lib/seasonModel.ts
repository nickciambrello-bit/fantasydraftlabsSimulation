// Shared rest-of-season model for the in-season and keeper tools: loads the
// league from Sleeper, builds the remaining regular-season weeks (real
// schedule) and playoff weeks from Sleeper's weekly projections, and knows
// the league's keeper and draft-order rules.

import {
  adpRoundForValue,
  ageFactor,
  ageOnSeasonStart,
  ageRange,
  keeperSurplus,
  expectedPickValue,
  royalRumbleLottery,
  drawLottery,
  type LeagueTeam,
  type RestOfSeasonOptions,
  type SimWeek,
} from "@fantasy-labs/engine";
import { fetchPlayerBirthDates } from "./players";
import { canKeep, keeperCostRoundFor, resolveRules, type LeagueRules } from "./leagueRules";
import { buildManagerNameLookup, fetchSleeperDraftPicks, fetchSleeperLeague, fetchSleeperRosters, fetchSleeperUsers } from "./sleeper";
import { currentWeek, fetchMatchups, fetchNflState, fetchWeekProjections, projectedPoints, WILL_NOT_PLAY, type WeekProjection } from "./sleeperSeason";

const lotteries = new Map<string, number[][]>();
/** A Royal Rumble draft lottery for `teams` teams plus `extra` random wrestlers (JandO: 12 + 3). */
export function rumbleLottery(teams: number, extra = 3): number[][] {
  const key = `${teams}|${extra}`;
  if (!lotteries.has(key)) lotteries.set(key, royalRumbleLottery(teams, extra, { rumbles: 20000, seed: "jando" }));
  return lotteries.get(key)!;
}

const draws = new Map<string, number[][]>();
/** A drawing-style lottery (see the engine's drawLottery), cached. */
export function drawingLottery(teams: number, lotteryTeams: number, picks: number, weights: number[]): number[][] {
  const key = `${teams}|${lotteryTeams}|${picks}|${weights.join(",")}`;
  if (!draws.has(key)) draws.set(key, drawLottery(teams, lotteryTeams, picks, weights, { draws: 20000, seed: "lottery" }));
  return draws.get(key)!;
}

/**
 * The season-sim options that come from league rules: draft order, lottery
 * and playoff seeding. `playoffTeams` sizes a drawing lottery that covers
 * "every team that missed the playoffs".
 */
export function rulesSimOptions(
  rules: LeagueRules,
  teams: number,
  playoffTeams = 6
): Pick<RestOfSeasonOptions, "draftOrder" | "lottery" | "pointsSeeds" | "divisionWinners"> {
  let lottery: number[][] | undefined;
  if (rules.lottery === "royal-rumble") lottery = rumbleLottery(teams, rules.lotteryExtraEntrants);
  else if (rules.lottery === "weighted" || rules.lottery === "equal") {
    const lotteryTeams = rules.lotteryTeams > 0 ? Math.min(teams, rules.lotteryTeams) : Math.max(1, teams - Math.min(teams, playoffTeams));
    const weights = rules.lottery === "equal" ? Array(lotteryTeams).fill(1) : rules.lotteryWeights ?? [];
    lottery = drawingLottery(teams, lotteryTeams, rules.lotteryPicks, weights);
  }
  return {
    draftOrder: rules.draftOrder,
    lottery,
    pointsSeeds: rules.pointsSeeds,
    divisionWinners: rules.divisionWinners,
  };
}

/** Season-sim options Sleeper itself knows: the weekly game against the league median. */
export function sleeperSimOptions(settings: Record<string, number> | undefined): Pick<RestOfSeasonOptions, "medianGame"> {
  return settings?.league_average_match === 1 ? { medianGame: true } : {};
}

const FLEX_SHARE: Record<string, Record<string, number>> = {
  FLEX: { RB: 0.45, WR: 0.45, TE: 0.1 },
  WRRB_FLEX: { RB: 0.5, WR: 0.5 },
  REC_FLEX: { WR: 0.8, TE: 0.2 },
  SUPER_FLEX: { QB: 0.8, RB: 0.1, WR: 0.1 },
};

/**
 * Next-season value of each player: projected points above a replacement-level
 * starter at HIS position, so a QB is compared with the 13th-best QB, not with
 * a waiver RB. Replacement = the projection of the first player past the
 * league's starters at that position (12 teams x 1 QB -> QB13, plus a share of
 * flex spots). Average projected week x 17 games x 0.85 (typical games played).
 */
/** Average projected points per game over the weeks a player is projected to play. */
export function averageWeekly(weeks: SimWeek[]): Map<string, number> {
  const avg = new Map<string, number>();
  const ids = new Set<string>();
  for (const w of weeks) for (const id of w.projections.keys()) ids.add(id);
  for (const id of ids) {
    const weekly = weeks.map((w) => w.projections.get(id) ?? 0).filter((v) => v > 0);
    if (weekly.length) avg.set(id, weekly.reduce((a, b) => a + b, 0) / weekly.length);
  }
  return avg;
}

/** Age this season for each player id, from birth dates (null when unknown). */
export function makeAgeOf(birthDates: Map<string, string>, season: number) {
  return (playerId: string): number | null => ageOnSeasonStart(birthDates.get(playerId), season);
}

/**
 * Next-season value of each player (see the comment above): this season's
 * average projected week, adjusted for age when `ageOf` is given (RB and WR
 * only, from the backtested age curves in the engine), above a replacement
 * starter at his position, x 17 games x 0.85.
 * `range(id)` gives the middle half of likely outcomes on the same scale.
 */
export function makeNextSeasonModel(
  weeks: SimWeek[],
  positionOf: (id: string) => string,
  slots: readonly string[],
  teams: number,
  ageOf?: (id: string) => number | null
) {
  const raw = averageWeekly(weeks);
  const factorOf = (id: string) => (ageOf ? ageFactor(positionOf(id), ageOf(id)) : 1);
  const avg = new Map([...raw].map(([id, v]) => [id, v * factorOf(id)]));
  const starters: Record<string, number> = {};
  for (const slot of slots) {
    if (FLEX_SHARE[slot]) for (const [pos, share] of Object.entries(FLEX_SHARE[slot])) starters[pos] = (starters[pos] ?? 0) + share;
    else if (slot !== "BN" && slot !== "IR" && slot !== "TAXI") starters[slot] = (starters[slot] ?? 0) + 1;
  }
  const byPos = new Map<string, number[]>();
  for (const [id, v] of avg) {
    const pos = positionOf(id);
    if (!byPos.has(pos)) byPos.set(pos, []);
    byPos.get(pos)!.push(v);
  }
  const replacement = new Map<string, number>();
  for (const [pos, list] of byPos) {
    list.sort((a, b) => b - a);
    const n = Math.max(1, Math.round((starters[pos] ?? 0) * teams) + 1);
    replacement.set(pos, list[Math.min(list.length - 1, n - 1)] ?? 0);
  }
  const above = (id: string, perWeek: number) => Math.max(0, (perWeek - (replacement.get(positionOf(id)) ?? perWeek)) * 17 * 0.85);
  const value = (playerId: string): number => {
    const a = avg.get(playerId);
    return a === undefined ? 0 : above(playerId, a);
  };
  const range = (playerId: string): { low: number; high: number } => {
    const a = avg.get(playerId);
    const r = ageRange(positionOf(playerId), ageOf?.(playerId));
    if (a === undefined || !r) return { low: value(playerId), high: value(playerId) };
    return { low: above(playerId, a * r.low), high: above(playerId, a * r.high) };
  };
  return { value, range, factorOf };
}

export function makeNextSeasonValue(
  weeks: SimWeek[],
  positionOf: (id: string) => string,
  slots: readonly string[],
  teams: number,
  ageOf?: (id: string) => number | null
) {
  return makeNextSeasonModel(weeks, positionOf, slots, teams, ageOf).value;
}

/**
 * Keeper cost round under the league's rules (default: round drafted this
 * year; undrafted, ADP round + 2). `keptThisYear`: he was already kept once.
 */
export function keeperCostRound(
  draftedRound: number | undefined,
  value: number,
  draftRounds: number,
  rules: LeagueRules = resolveRules(null),
  keptThisYear = false
): number {
  return keeperCostRoundFor(rules, draftedRound, adpRoundForValue(value, draftRounds), draftRounds, keptThisYear ? 1 : 0);
}

export type KeeperOption = { playerId: string; value: number; costRound: number; cost: number; surplus: number };

/**
 * `savedRules`: the league's saved rules (lib/leagueRules fetchSavedRules);
 * leave out to use the defaults for this league.
 */
export async function loadSeasonModel(sleeperLeagueId: string, seed: string, savedRules?: Partial<LeagueRules> | null) {
  const rules = resolveRules(savedRules, sleeperLeagueId);
  const [state, sleeperLeague, rosters, users, draftPicks, birthDates] = await Promise.all([
    fetchNflState(),
    fetchSleeperLeague(sleeperLeagueId),
    fetchSleeperRosters(sleeperLeagueId),
    fetchSleeperUsers(sleeperLeagueId),
    fetchSleeperDraftPicks(sleeperLeagueId).catch(() => []),
    fetchPlayerBirthDates().catch(() => new Map<string, string>()),
  ]);
  const names = buildManagerNameLookup(users, rosters);
  const settings = sleeperLeague.settings ?? {};
  const slots = sleeperLeague.roster_positions ?? [];
  const scoring = sleeperLeague.scoring_settings ?? {};
  const week = currentWeek(state);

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
        p.injuryStatus && WILL_NOT_PLAY.has(p.injuryStatus) ? 0 : projectedPoints(p.stats, scoring, p.position, p.ours, p.espnStats),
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
      division: r.settings.division ?? 0,
    };
  });

  const simOptions: RestOfSeasonOptions = {
    slots,
    playoffTeams,
    regularWeeks,
    playoffWeeks,
    sims: 3000,
    seed,
    ...rulesSimOptions(rules, rosters.length, playoffTeams),
    ...sleeperSimOptions(settings),
  };

  const keepers = rules.keeperCount ?? settings.max_keepers ?? 0;
  const draftRounds = Math.min(20, slots.filter((s) => s !== "IR" && s !== "TAXI").length);
  const keptThisYear = new Set(draftPicks.filter((p) => p.is_keeper).map((p) => p.player_id));
  const draftedRound = new Map(draftPicks.map((p) => [p.player_id, p.round]));
  // Player values come from the whole season's weekly projections: the weeks
  // already played (as projected beforehand) plus the rest of the season. Using
  // the full year keeps a star who got hurt in November in the picture for
  // next year instead of dropping him because he has no games left.
  const season = sleeperLeague.season || state.season;
  const pastCount = inSeason ? Math.min(17, week - 1) : 17;
  const pastMaps = await Promise.all(
    Array.from({ length: pastCount }, (_, i) => fetchWeekProjections(season, i + 1, true).catch(() => new Map<string, WeekProjection>()))
  );
  for (const map of pastMaps) for (const [id, p] of map) if (!info.has(id)) info.set(id, p);
  const valueWeeks: SimWeek[] = [
    ...pastMaps.map((map, i) => ({
      week: i + 1,
      matchups: [] as [string, string][],
      projections: new Map([...map.values()].map((p) => [p.playerId, projectedPoints(p.stats, scoring, p.position, p.ours, p.espnStats)])),
    })),
    ...[...regularWeeks, ...playoffWeeks].filter((w) => w.week <= 17),
  ];
  const weeklyAvg = averageWeekly(valueWeeks);
  const ageOf = makeAgeOf(birthDates, Number(season));
  const next = makeNextSeasonModel(valueWeeks, (id) => info.get(id)?.position ?? "?", slots, rosters.length, ageOf);
  const nextSeasonValue = next.value;

  /**
   * Every keeper option on a team, best surplus first. Players the rules
   * don't allow (kept this year under a one-year limit, drafted in a banned
   * early round) are left out. (Longer limits would need
   * earlier seasons' drafts; for now only this year's is checked.)
   */
  const keeperOptions = (team: LeagueTeam, slotOdds: number[]): KeeperOption[] =>
    team.players
      .filter((p) => canKeep(rules, draftedRound.get(p.id), keptThisYear.has(p.id)))
      .map((p) => {
        const value = nextSeasonValue(p.id);
        const costRound = keeperCostRound(draftedRound.get(p.id), value, draftRounds, rules, keptThisYear.has(p.id));
        const cost = expectedPickValue(slotOdds, costRound, keepers);
        return { playerId: p.id, value, costRound, cost, surplus: keeperSurplus(value, cost) };
      })
      .sort((a, b) => b.surplus - a.surplus || b.value - a.value);

  return {
    rules,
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
    draftSeason: ["pre_draft", "drafting"].includes(sleeperLeague.status ?? "") ? Number(sleeperLeague.season) : Number(sleeperLeague.season || state.season) + 1,
    weeklyAvg,
    keeperOptions,
    nextSeasonValue,
    nextSeasonRange: next.range,
    ageFactorOf: next.factorOf,
    ageOf,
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
  /** Likely range of rounds he plays like next year (middle half of outcomes), best first. */
  roundRange: [number, number];
  /** Age this season (null if unknown) and the age adjustment applied to his value (1 = none). */
  age: number | null;
  ageFactor: number;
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
      const range = model.nextSeasonRange(o.playerId);
      const roundRange: [number, number] = [adpRoundForValue(range.high, model.draftRounds), adpRoundForValue(range.low, model.draftRounds)];
      const age = model.ageOf(o.playerId);
      const ageFactor = model.ageFactorOf(o.playerId);
      const surplus = ownsPick ? o.surplus : 0;
      const base = !ownsPick
        ? `This team doesn't own its round ${o.costRound} pick next year, so it would need that pick back to keep him.`
        : surplus >= 35
          ? `Projects like a round ${valueRound} player but only costs a round ${o.costRound} pick, a big edge in draft capital.`
          : surplus > 0
            ? `Worth a bit more than the round ${o.costRound} pick he costs (he projects like a round ${valueRound} player).`
            : `The round ${o.costRound} pick is probably worth more than keeping him.`;
      const ageNote =
        age === null || Math.abs(ageFactor - 1) < 0.04
          ? ""
          : ageFactor < 1
            ? ` At ${Math.floor(age)}, ${p?.position ?? "players"}s like him have kept about ${Math.round(ageFactor * 100)}% of a typical starter's production the next year, so his value is trimmed.`
            : ` At ${Math.floor(age)}, he's at the age where ${p?.position ?? "player"}s usually hold or grow their production.`;
      const reason = base + ageNote;
      return {
        ...o,
        surplus,
        rosterId,
        name: p?.name ?? o.playerId,
        position: p?.position ?? "?",
        team: p?.team ?? null,
        undrafted: !model.draftedRound.has(o.playerId),
        valueRound,
        roundRange,
        age,
        ageFactor,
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
