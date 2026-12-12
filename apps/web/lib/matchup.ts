// Matchup tab: your team next to any team in the league for one week, player
// by player, with each side's likely range and your chance to win.
//
// Display only. It reuses the Lineup tab's pieces and adds no new prediction:
// - projections: the same weekly blend (Sleeper + ours, league scoring) and
//   calibrated floor / median / ceiling (engine weekRange);
// - win odds: the same simulation (engine simulateMatchup via headToHead,
//   6,000 sims, same seed as the Lineup tab);
// - lineups: what each team has set in Sleeper, else its best projected lineup,
//   which is how the Lineup tab treats your opponent;
// - players whose game started are locked and count their real points.
// Nothing here is logged to the prediction ledger.

import { bestProjectedLineup, headToHead, weekRange, type WeeklyPlayer } from "@fantasy-labs/engine";
import { fetchGameStatus, withGameState, type GameStatus } from "./gameLocks";
import { withLiveStatus, type InjuryInfo } from "./injuries";
import { fetchInjuryReport } from "./players";
import { buildManagerNameLookup, fetchSleeperLeague, fetchSleeperRosters, fetchSleeperUsers, type SleeperRoster } from "./sleeper";
import {
  currentWeek,
  fetchMatchups,
  fetchNflState,
  fetchWeekProjections,
  projectedPoints,
  WILL_NOT_PLAY,
  type SleeperMatchup,
  type WeekProjection,
} from "./sleeperSeason";
import { findMyRoster } from "./homeWeek";

export const MATCHUP_SIMS = 6000;
const NOT_STARTING = new Set(["BN", "IR", "TAXI"]);

export type MatchupPlayer = WeeklyPlayer & {
  name: string;
  team: string | null;
  opponent: string | null;
  status: string | null;
  injury?: InjuryInfo | null;
  note?: string;
  floor: number | null;
  median: number | null;
  ceiling: number | null;
};

export type MatchupSlot = { slot: string; player: MatchupPlayer | null };

export type MatchupSide = {
  rosterId: number;
  name: string;
  record: string;
  /** true = the lineup set in Sleeper; false = nobody set one, so their best projected lineup. */
  fromSleeper: boolean;
  lineup: MatchupSlot[];
  bench: MatchupPlayer[];
  mean: number;
  range: [number, number];
  /** Points already scored by starters whose games have started. */
  scoredSoFar: number;
};

export type FieldRow = { rosterId: number; name: string; winPct: number; myMean: number; theirMean: number; realOpponent: boolean };

export type MatchupView =
  | { kind: "pick-team"; week: number; teams: { rosterId: number; name: string }[]; ownRosterId: number | null }
  | {
      kind: "ready";
      week: number;
      teams: { rosterId: number; name: string }[];
      ownRosterId: number | null;
      /** Your real opponent this week (null on a bye). */
      realOpponentId: number | null;
      a: MatchupSide;
      b: MatchupSide | null;
      /** Chance side A wins, 0-100 (null when there is no side B). */
      winPct: number | null;
      /** Side A's lineup against every other team's lineup this week. */
      field: FieldRow[];
    };

/** One player's week: blended projection (0 if ruled out) with its calibrated range. */
export function matchupPlayer(id: string, proj: WeekProjection | undefined, scoring: Record<string, number>, report?: Map<string, InjuryInfo>): MatchupPlayer {
  if (!proj) return { id, name: id, position: "?", projection: 0, team: null, opponent: null, status: null, note: "No game this week", floor: 0, median: 0, ceiling: 0 };
  const out = proj.injuryStatus !== null && WILL_NOT_PLAY.has(proj.injuryStatus);
  const projection = out ? 0 : projectedPoints(proj.stats, scoring, proj.position, proj.ours, proj.espnStats);
  const range = weekRange(projection, proj.position);
  return {
    id,
    name: proj.name || id,
    position: proj.position,
    projection,
    team: proj.team,
    opponent: proj.opponent,
    status: proj.injuryStatus,
    injury: withLiveStatus(report?.get(id), proj.injuryStatus),
    note: out ? `${proj.injuryStatus}: not expected to play` : undefined,
    floor: range?.floor ?? null,
    median: range?.median ?? null,
    ceiling: range?.ceiling ?? null,
  };
}

/**
 * A team's starting lineup: Sleeper's starters lined up with the league's
 * starting slots (Sleeper lists one id per non-bench slot, in roster_positions
 * order), or the best projected lineup when nothing is set.
 */
export function sideLineup(players: MatchupPlayer[], slots: readonly string[], starters: readonly (string | null)[] | null | undefined): { lineup: MatchupSlot[]; fromSleeper: boolean } {
  const set = (starters ?? []).filter((id) => id && id !== "0");
  const byId = new Map(players.map((p) => [p.id, p]));
  if (set.length) {
    const startSlots = slots.filter((s) => !NOT_STARTING.has(s));
    return {
      fromSleeper: true,
      lineup: startSlots.map((slot, i) => {
        const id = starters?.[i];
        return { slot, player: id && id !== "0" ? byId.get(id) ?? null : null };
      }),
    };
  }
  return { fromSleeper: false, lineup: bestProjectedLineup(players, slots).map((s) => ({ slot: s.slot, player: s.player ? byId.get(s.player.id) ?? null : null })) };
}

const startersOf = (lineup: MatchupSlot[]) => lineup.flatMap((s) => (s.player ? [s.player] : []));
const recordOf = (r: SleeperRoster | undefined) => (r ? `${r.settings.wins}-${r.settings.losses}${r.settings.ties ? `-${r.settings.ties}` : ""}` : "");

type SideInput = { rosterId: number; name: string; roster?: SleeperRoster; matchup?: SleeperMatchup };

function buildPlayers(side: SideInput, projections: Map<string, WeekProjection>, scoring: Record<string, number>, report: Map<string, InjuryInfo>, games: Map<string, GameStatus>): MatchupPlayer[] {
  const ids = side.matchup?.players ?? side.roster?.players ?? [];
  return ids.map((id) => {
    const p = matchupPlayer(id, projections.get(id), scoring, report);
    return withGameState(p, p.team, games, side.matchup);
  });
}

/** Everything the Matchup tab and the Claude matchup tool show. */
export async function loadMatchupView(args: {
  sleeperLeagueId: string;
  /** Seed prefix: the league's row id, so the seed matches the Lineup tab's (`${id}|${week}`). */
  seedPrefix: string;
  sleeperUsername: string | null;
  week?: number;
  team?: number | null;
  opponent?: number | null;
}): Promise<MatchupView> {
  const [state, league, rosters, users] = await Promise.all([
    fetchNflState(),
    fetchSleeperLeague(args.sleeperLeagueId),
    fetchSleeperRosters(args.sleeperLeagueId),
    fetchSleeperUsers(args.sleeperLeagueId),
  ]);
  const week = args.week || currentWeek(state);
  const names = buildManagerNameLookup(users, rosters);
  const nameOf = (rid: number) => names[rid]?.name ?? `Team ${rid}`;
  const teams = rosters.map((r) => ({ rosterId: r.roster_id, name: nameOf(r.roster_id) }));
  const ownRosterId = findMyRoster(users, rosters, args.sleeperUsername);
  const aId = args.team || ownRosterId;
  if (!aId || !rosters.some((r) => r.roster_id === aId)) return { kind: "pick-team", week, teams, ownRosterId };

  const [matchups, projections, report, games] = await Promise.all([
    fetchMatchups(args.sleeperLeagueId, week),
    fetchWeekProjections(state.season, week),
    fetchInjuryReport(Number(state.season)),
    fetchGameStatus(state.season, week),
  ]);
  const scoring = league.scoring_settings ?? {};
  const slots = league.roster_positions ?? [];
  const mA = matchups.find((m) => m.roster_id === aId);
  const realOpp = mA?.matchup_id ? matchups.find((m) => m.matchup_id === mA.matchup_id && m.roster_id !== aId) : undefined;
  const realOpponentId = realOpp?.roster_id ?? null;
  const bId = args.opponent && args.opponent !== aId && rosters.some((r) => r.roster_id === args.opponent) ? args.opponent : realOpponentId;

  const sideInput = (rid: number): SideInput => ({ rosterId: rid, name: nameOf(rid), roster: rosters.find((r) => r.roster_id === rid), matchup: matchups.find((m) => m.roster_id === rid) });
  const lineups = new Map<number, { players: MatchupPlayer[]; lineup: MatchupSlot[]; fromSleeper: boolean }>();
  const lineupFor = (rid: number) => {
    let l = lineups.get(rid);
    if (!l) {
      const input = sideInput(rid);
      const players = buildPlayers(input, projections, scoring, report, games);
      l = { players, ...sideLineup(players, slots, input.matchup?.starters) };
      lineups.set(rid, l);
    }
    return l;
  };

  // A's draws are shared across every pairing (same seed, same "me" side), so
  // each team's odds below come from the same simulated weeks for your players.
  const cache = new Map<string, Float64Array>();
  const opts = { sims: MATCHUP_SIMS, seed: `${args.seedPrefix}|${week}`, cache };
  const A = lineupFor(aId);
  const aStarters = startersOf(A.lineup);

  const field: FieldRow[] = rosters
    .filter((r) => r.roster_id !== aId)
    .map((r) => {
      const h = headToHead(aStarters, startersOf(lineupFor(r.roster_id).lineup), opts);
      return { rosterId: r.roster_id, name: nameOf(r.roster_id), winPct: h.winPct, myMean: h.aMean, theirMean: h.bMean, realOpponent: r.roster_id === realOpponentId };
    })
    .sort((x, y) => y.winPct - x.winPct);

  const side = (rid: number, l: { players: MatchupPlayer[]; lineup: MatchupSlot[]; fromSleeper: boolean }, mean: number, range: [number, number]): MatchupSide => {
    const on = new Set(startersOf(l.lineup).map((p) => p.id));
    return {
      rosterId: rid,
      name: nameOf(rid),
      record: recordOf(rosters.find((r) => r.roster_id === rid)),
      fromSleeper: l.fromSleeper,
      lineup: l.lineup,
      bench: l.players.filter((p) => !on.has(p.id)).sort((x, y) => y.projection - x.projection),
      mean,
      range,
      scoredSoFar: startersOf(l.lineup).reduce((s, p) => s + (p.locked ? p.actual ?? 0 : 0), 0),
    };
  };

  if (!bId) {
    const solo = headToHead(aStarters, [], opts);
    return { kind: "ready", week, teams, ownRosterId, realOpponentId, a: side(aId, A, solo.aMean, solo.aRange), b: null, winPct: null, field };
  }
  const B = lineupFor(bId);
  const h = headToHead(aStarters, startersOf(B.lineup), opts);
  return {
    kind: "ready",
    week,
    teams,
    ownRosterId,
    realOpponentId,
    a: side(aId, A, h.aMean, h.aRange),
    b: side(bId, B, h.bMean, h.bRange),
    winPct: h.winPct,
    field,
  };
}
