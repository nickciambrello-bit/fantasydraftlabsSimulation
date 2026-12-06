// "This week" summary for the dashboard: one quick look at each league
// (matchup, lineup, top waiver pickup, playoff race) using the same models
// and settings as the Lineup, Waivers and Playoff plan tabs, so the numbers
// on the home page match the numbers one click deeper.
// Display only: nothing here is logged to the prediction ledger.

import { bestProjectedLineup, rankPickups, simulateRestOfSeason, SLOT_ELIGIBILITY, startSitAdvice, type WeeklyPlayer } from "@fantasy-labs/engine";
import { loadSeasonModel } from "./seasonModel";
import { fetchMatchups } from "./sleeperSeason";
import { injurySeverity } from "./injuries";
import { fetchGameStatus, withGameState } from "./gameLocks";
import type { LeagueRules } from "./leagueRules";

export type HomeWeek =
  | { kind: "offseason"; season: number; status: string | null }
  | { kind: "pick-team" }
  | {
      kind: "in-season";
      week: number;
      team: string;
      rosterId: number;
      inPlayoffs: boolean;
      matchup: null | { opponent: string; winPct: number; myPoints: number; oppPoints: number };
      lineup: null | { changes: number; gain: number; sleeperDiffers: boolean };
      /** Starters set in Sleeper (or our lineup) with an injury designation. */
      hurt: { id: string; name: string; status: string }[];
      pickup: null | { id: string; name: string; position: string; points: number; drop: string | null; weeks: number };
      race: null | { playoffPct: number; champPct: number };
    };

const r1 = (n: number) => Math.round(n * 10) / 10;
const MAX_WEEKS = 6;
const CANDIDATES = 40;

export function findMyRoster(
  users: { user_id: string; display_name?: string | null }[],
  rosters: { roster_id: number; owner_id: string | null }[],
  sleeperUsername: string | null | undefined
): number | null {
  if (!sleeperUsername) return null;
  const me = users.find((u) => u.display_name?.toLowerCase() === sleeperUsername.toLowerCase());
  return rosters.find((r) => me && r.owner_id === me.user_id)?.roster_id ?? null;
}

export async function loadHomeWeek(league: { id: string; sleeper_league_id: string; sleeper_username: string | null }, savedRules?: Partial<LeagueRules> | null): Promise<HomeWeek> {
  // Same seed as the Playoff plan tab, so its playoff chance matches.
  const model = await loadSeasonModel(league.sleeper_league_id, `${league.sleeper_league_id}|playoff-plan`, savedRules);
  const { info, slots, rosters, users, names, state, week } = model;
  if (!model.inSeason) return { kind: "offseason", season: Number(model.sleeperLeague.season || state.season), status: model.sleeperLeague.status ?? null };

  const myRosterId = findMyRoster(users, rosters, league.sleeper_username);
  const myRoster = rosters.find((r) => r.roster_id === myRosterId);
  if (!myRosterId || !myRoster) return { kind: "pick-team" };
  const teamName = (rid: number) => names[rid]?.name ?? `Team ${rid}`;
  const label = (id: string) => info.get(id)?.name || id;
  const allWeeks = [...model.regularWeeks, ...model.playoffWeeks];
  const thisWeek = allWeeks.find((w) => w.week === week);
  const proj = (id: string) => thisWeek?.projections.get(id) ?? 0;
  const player = (id: string): WeeklyPlayer => ({ id, position: info.get(id)?.position ?? "?", projection: proj(id) });

  // 1. This week's matchup and lineup: same inputs, sims and seed as the Lineup tab.
  const [matchups, games] = await Promise.all([fetchMatchups(league.sleeper_league_id, week).catch(() => []), fetchGameStatus(state.season, week)]);
  const mine = matchups.find((m) => m.roster_id === myRosterId);
  const opp = mine?.matchup_id ? matchups.find((m) => m.matchup_id === mine.matchup_id && m.roster_id !== myRosterId) : undefined;
  const myIds = mine?.players ?? myRoster.players ?? [];
  const setStarters = new Set((mine?.starters ?? []).filter((id) => id && id !== "0"));
  let matchup: Extract<HomeWeek, { kind: "in-season" }>["matchup"] = null;
  let lineup: Extract<HomeWeek, { kind: "in-season" }>["lineup"] = null;
  let ourStarters = new Set<string>();
  if (opp && thisWeek) {
    // Players whose game has kicked off stay where Sleeper locked them and count their real points.
    const roster = myIds.map((id) => withGameState(player(id), info.get(id)?.team, games, mine));
    const oppPlayers = (opp.players ?? []).map((id) => withGameState(player(id), info.get(id)?.team, games, opp));
    const oppSet = (opp.starters ?? []).filter((id) => id && id !== "0");
    const oppStarters = oppSet.length ? oppPlayers.filter((p) => oppSet.includes(p.id)) : bestProjectedLineup(oppPlayers, slots).flatMap((s) => (s.player ? [s.player] : []));
    const advice = startSitAdvice(roster, slots, oppStarters, { sims: 6000, seed: `${league.id}|${week}`, current: mine?.starters });
    ourStarters = new Set(advice.lineup.flatMap((s) => (s.player ? [s.player.id] : [])));
    matchup = { opponent: teamName(opp.roster_id), winPct: r1(advice.winPct), myPoints: r1(advice.myMean), oppPoints: r1(advice.oppMean) };
    lineup = {
      changes: advice.changes.length,
      gain: r1(advice.winPct - advice.projectedLineupWinPct),
      sleeperDiffers: setStarters.size > 0 && [...ourStarters].some((id) => !setStarters.has(id)),
    };
  }
  const starters = setStarters.size ? setStarters : ourStarters;
  const hurt = [...starters]
    .map((id) => ({ id, name: label(id), status: info.get(id)?.injuryStatus ?? "" }))
    .filter((p) => p.status && injurySeverity(p.status) !== null);

  // 2. Best waiver pickup: same weeks, candidates and ranking as the Waivers tab's "All" list.
  const upcoming = allWeeks.filter((w) => w.week >= week).slice(0, MAX_WEEKS);
  const upcomingIds = new Set(upcoming.flatMap((w) => [...w.projections.keys()]));
  const rostered = new Set(rosters.flatMap((r) => r.players ?? []));
  const reserve = new Set([...(myRoster.reserve ?? []), ...(myRoster.taxi ?? [])]);
  const myPlayers = (myRoster.players ?? []).filter((id) => !reserve.has(id)).map((id) => ({ id, position: info.get(id)?.position ?? "?" }));
  const rosterFull = myPlayers.length >= slots.filter((s) => s !== "IR" && s !== "TAXI").length;
  const startable = new Set(slots.flatMap((s) => (s === "K" || s === "DEF" ? [s] : SLOT_ELIGIBILITY[s] ?? [])));
  const total = (id: string) => upcoming.reduce((s, w) => s + (w.projections.get(id) ?? 0), 0);
  const freeAgents = [...upcomingIds]
    .filter((id) => !rostered.has(id) && startable.has(info.get(id)?.position ?? "?"))
    .sort((a, b) => total(b) - total(a))
    .slice(0, CANDIDATES)
    .map((id) => ({ id, position: info.get(id)?.position ?? "?" }));
  const top = upcoming.length ? rankPickups(myPlayers, freeAgents, upcoming, slots, { rosterFull, limit: 1 })[0] : undefined;
  const pickup = top
    ? { id: top.player.id, name: label(top.player.id), position: top.player.position, points: r1(top.netPoints), drop: top.drop ? label(top.drop.player.id) : null, weeks: upcoming.length }
    : null;

  // 3. Playoff race: same sim as the Playoff plan tab.
  let race: Extract<HomeWeek, { kind: "in-season" }>["race"] = null;
  if (model.playoffWeeks.length) {
    const outlooks = simulateRestOfSeason(model.teams, { ...model.simOptions, sims: 2000, focusTeam: String(myRosterId) });
    const o = outlooks.find((x) => x.id === String(myRosterId));
    if (o) race = { playoffPct: Math.round(o.playoffPct), champPct: Math.round(o.champPct) };
  }

  return {
    kind: "in-season",
    week,
    team: teamName(myRosterId),
    rosterId: myRosterId,
    inPlayoffs: model.regularWeeks.length === 0,
    matchup,
    lineup,
    hurt,
    pickup,
    race,
  };
}
