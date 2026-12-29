// The app's features as MCP tools, so Claude (or any AI that speaks MCP) can
// act as a chat layer over a Sleeper league. Every tool is read-only: it
// loads the league fresh from Sleeper, runs the same engine as the web pages
// and returns plain JSON for the AI to explain.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { SupabaseClient } from "@supabase/supabase-js";
import {
  adpRoundForValue,
  applyTrade,
  bestProjectedLineup,
  compareDraftSlots,
  DEFAULT_PICK_RATE,
  DRAFT_LESSONS,
  BREAKOUT_EXAMPLES,
  BREAKOUT_TRACK_RECORD,
  evaluateTrade,
  expectedPickValue,
  faabBidAdvice,
  keeperSurplus,
  PLAN_STRATEGIES,
  rankPickups,
  runStrategy,
  simulateRestOfSeason,
  SLOT_ELIGIBILITY,
  startSitAdvice,
  strategyTrackRecord,
  swapStyle,
  summarizeDraftPlan,
  type FaabClaim,
  type LeagueTeam,
  type PlanSetup,
  type TeamOutlook,
  type WeeklyPlayer,
  type WeekRoster,
  weekRange,
  sourceDisagreement,
  weekBoomBust,
  weekBoomThresholds,
} from "@fantasy-labs/engine";
import { buildDraftRoomSetup } from "@/lib/draftSetup";
import { buildPlayoffPlan, stanceAdvice, STYLE_LABEL } from "@/lib/lateSeason";
import { logPredictions } from "@/lib/ledger/log";
import { outlookPredictions, startSitPredictions, tradePrediction, waiverPredictions } from "@/lib/ledger/predictions";
import { loadLedger, summarizeLedger } from "@/lib/ledger/report";
import { fetchGameStatus, lockLabel, withGameState } from "@/lib/gameLocks";
import { loadClaims } from "@/lib/faabClaims";
import { fetchInjuryReport, normalizePlayerName } from "@/lib/players";
import { describeInjury, injuryForTool, injurySeverity, withLiveStatus, type InjuryInfo } from "@/lib/injuries";
import { buildKeeperRankings, keeperCostRound, loadSeasonModel, makeNextSeasonValue } from "@/lib/seasonModel";
import { canKeep, fetchSavedRules } from "@/lib/leagueRules";
import { loadManagerTendencies } from "@/lib/managerTendencies";
import { loadDraftReview } from "@/lib/draftReview";
import { loadBreakoutShortlist } from "@/lib/breakouts";
import { buildTradeContext, counterOffers, tradeWorth } from "@/lib/tradeTools";
import { loadTradeSetup } from "@/lib/tradeSetup";
import { loadTradeHistory } from "@/lib/tradeHistory";
import { loadBanter } from "@/lib/banter/load";
import { liveDraftAdvice } from "@/lib/liveCoach";
import { loadMatchupView, MATCHUP_SIMS, type MatchupPlayer, type MatchupSide } from "@/lib/matchup";
import { formatMetric, leaders, matchupLabel, MAX_COMPARE, metricsFor, metricValue, rosLastWeek, GROUPS, GROUP_LABEL, WINDOW_LABEL, type CompareWindow } from "@/lib/compare";
import { loadCandidates, loadComparison } from "@/lib/compareServer";
import {
  buildManagerNameLookup,
  deriveScoringType,
  fetchSleeperDraftPicks,
  fetchSleeperLeague,
  fetchSleeperRosters,
  fetchSleeperUsers,
  type SleeperRoster,
  type SleeperUser,
} from "@/lib/sleeper";
import {
  fetchMatchups,
  currentWeek,
  fetchNflState,
  fetchTradedPicks,
  fetchWeekProjections,
  positionRanks,
  projectedPoints,
  ourWeekPointsFor,
  sleeperProjectedPoints,
  WILL_NOT_PLAY,
  type WeekProjection,
} from "@/lib/sleeperSeason";

/** Who is asking: a Supabase client signed in as them (row-level security limits it to their own rows). */
export type UserContext = { supabase: SupabaseClient; userId: string; origin: string };
type ConnectorDefaults = { sleeperUsername?: string };

const r1 = (n: number) => Math.round(n * 10) / 10;

type Json = Record<string, unknown>;
const ok = (data: unknown) => ({
  content: [{ type: "text" as const, text: JSON.stringify(stamp(data)) }],
});
const fail = (e: unknown) => ({
  isError: true,
  content: [{ type: "text" as const, text: `Error: ${(e as Error)?.message ?? String(e)}` }],
});
function stamp(data: unknown) {
  const now = new Date().toISOString();
  return data && typeof data === "object" && !Array.isArray(data)
    ? { respondedAt: now, source: "Sleeper (live, fetched just now)", ...(data as Json) }
    : { respondedAt: now, data };
}
const run =
  <A>(fn: (a: A) => unknown | Promise<unknown>) =>
  async (a: A) => {
    try {
      return ok(await fn(a));
    } catch (e) {
      return fail(e);
    }
  };

// ------------------------------------------------------------------ helpers

class UserError extends Error {}

type MyLeague = { id: string; name: string; season: string | number | null; sleeper_league_id: string; sleeper_username: string | null };

async function myLeagues(ctx: UserContext): Promise<MyLeague[]> {
  const { data, error } = await ctx.supabase
    .from("leagues")
    .select("id, name, season, sleeper_league_id, sleeper_username")
    .eq("user_id", ctx.userId)
    .order("season", { ascending: false });
  if (error) throw new Error(`Could not load your leagues: ${error.message}`);
  return (data ?? []) as MyLeague[];
}

/** One of the signed-in person's connected leagues, by name or Sleeper id; empty = their only (or newest) league. */
async function resolveLeague(ctx: UserContext, given: string | undefined) {
  const all = await myLeagues(ctx);
  if (!all.length) throw new UserError(`This account has no connected leagues yet. Connect a Sleeper league at ${ctx.origin}/connect-sleeper, then ask again.`);
  const q = (given ?? "").trim().toLowerCase();
  const list = () => all.map((l) => `${l.name} (${l.season}, id ${l.sleeper_league_id})`).join("; ");
  let league: MyLeague | undefined;
  if (!q) {
    const newest = all.filter((l) => String(l.season) === String(all[0].season));
    if (newest.length > 1) throw new UserError(`Which league? Pass its name. Your leagues: ${list()}`);
    league = newest[0];
  } else {
    league =
      all.find((l) => l.sleeper_league_id === q) ??
      all.find((l) => l.name.toLowerCase() === q) ??
      (all.filter((l) => l.name.toLowerCase().includes(q)).length >= 1 ? all.filter((l) => l.name.toLowerCase().includes(q))[0] : undefined);
    if (!league) throw new UserError(`"${given}" isn't one of your connected leagues. Your leagues: ${list()}`);
  }
  return { league, id: league.sleeper_league_id, d: { sleeperUsername: league.sleeper_username ?? undefined } as ConnectorDefaults };
}

/** Keepers saved on the app's Keepers page for this league. */
async function savedKeepers(ctx: UserContext, leagueRowId: string) {
  const { data } = await ctx.supabase.from("keepers").select("sleeper_user_id, manager_name, player_name, round").eq("league_id", leagueRowId);
  return (data ?? []) as { sleeper_user_id: string | null; manager_name: string; player_name: string; round: number }[];
}

/** One of the person's uploaded rankings: by name, else the newest. "none" = no rankings. */
async function pickRankings(ctx: UserContext, wanted: string | undefined) {
  if (wanted?.trim().toLowerCase() === "none") return null;
  const { data: sources } = await ctx.supabase
    .from("ranking_sources")
    .select("id, name, created_at")
    .eq("user_id", ctx.userId)
    .order("created_at", { ascending: false });
  if (!sources?.length) {
    if (wanted) throw new UserError("You haven't uploaded any rankings yet (Rankings page in the app).");
    return null;
  }
  const q = wanted?.trim().toLowerCase();
  const source = q ? sources.find((s) => s.name.toLowerCase() === q) ?? sources.find((s) => s.name.toLowerCase().includes(q)) : sources[0];
  if (!source) throw new UserError(`No uploaded ranking called "${wanted}". Yours: ${sources.map((s) => s.name).join(", ")}`);
  const { data: entries } = await ctx.supabase
    .from("ranking_entries")
    .select("rank, adp, player_name_clean, position, team, sleeper_player_id")
    .eq("ranking_source_id", source.id)
    .limit(1000);
  return { id: source.id as string, name: source.name as string, entries: entries ?? [], all: sources.map((s) => s.name as string) };
}

const teamLabel = (names: Record<number, { name: string }>, users: SleeperUser[], r: SleeperRoster) => {
  const u = users.find((x) => x.user_id === r.owner_id);
  return { rosterId: r.roster_id, team: names[r.roster_id]?.name ?? `Team ${r.roster_id}`, manager: u?.display_name ?? null };
};

/**
 * Finds a roster from a roster id, team name or Sleeper username (partial,
 * case-insensitive). Falls back to the connector's Sleeper username.
 */
function findRoster(
  rosters: SleeperRoster[],
  users: SleeperUser[],
  names: Record<number, { name: string }>,
  query: string | undefined,
  d: ConnectorDefaults,
  what = "team"
): SleeperRoster {
  const q = (query ?? d.sleeperUsername ?? "").trim().toLowerCase();
  const list = () => rosters.map((r) => teamLabel(names, users, r)).map((t) => `${t.rosterId}: ${t.team}${t.manager ? ` (${t.manager})` : ""}`).join("; ");
  if (!q) throw new UserError(`Which ${what}? Pass a team name, Sleeper username or roster id. Teams: ${list()}`);
  if (/^\d{1,2}$/.test(q)) {
    const r = rosters.find((x) => x.roster_id === Number(q));
    if (r) return r;
  }
  const ownerOf = (r: SleeperRoster) => users.find((u) => u.user_id === r.owner_id);
  const fields = (r: SleeperRoster) => [names[r.roster_id]?.name, ownerOf(r)?.display_name, ownerOf(r)?.metadata?.team_name].filter(Boolean).map((s) => s!.toLowerCase());
  const exact = rosters.filter((r) => fields(r).includes(q));
  if (exact.length === 1) return exact[0];
  const partial = rosters.filter((r) => fields(r).some((f) => f.includes(q)));
  if (partial.length === 1) return partial[0];
  throw new UserError(`${partial.length > 1 ? "More than one" : "No"} ${what} matches "${query ?? d.sleeperUsername}". Teams: ${list()}`);
}

/** Matches player names against a set of player ids (on a roster). */
function matchPlayers(wanted: string[], ids: string[], nameOf: (id: string) => string, side: string): string[] {
  return wanted.map((w) => {
    const q = normalizePlayerName(w);
    const exact = ids.filter((id) => normalizePlayerName(nameOf(id)) === q || id === w.trim());
    if (exact.length === 1) return exact[0];
    const partial = ids.filter((id) => normalizePlayerName(nameOf(id)).includes(q));
    if (partial.length === 1) return partial[0];
    throw new UserError(
      `${partial.length > 1 ? "More than one player" : "No player"} on ${side} matches "${w}". Roster: ${ids.map(nameOf).join(", ")}`
    );
  });
}

function weekPlayer(id: string, proj: WeekProjection | undefined, scoring: Record<string, number>) {
  if (!proj) return { id, name: id, position: "?", projection: 0, team: null, opponent: null, status: null, note: "No game this week", proj: undefined };
  const out = proj.injuryStatus !== null && WILL_NOT_PLAY.has(proj.injuryStatus);
  return {
    id,
    name: proj.name || id,
    position: proj.position,
    projection: out ? 0 : projectedPoints(proj.stats, scoring, proj.position, proj.ours, proj.espnStats),
    team: proj.team,
    opponent: proj.opponent,
    status: proj.injuryStatus,
    note: out ? `${proj.injuryStatus}: not expected to play` : undefined,
    proj,
  };
}

/**
 * A player's week for Claude: the blended projection with a calibrated floor /
 * median / ceiling, both sources behind it, and game context. 8 in 10 games
 * land between floor and ceiling (docs/backtests/weekly-projections.md).
 */
function weekOutlook(p: ReturnType<typeof weekPlayer>, scoring: Record<string, number>) {
  const range = weekRange(p.projection, p.position);
  const proj = p.proj;
  const out = p.projection === 0 && !!p.note;
  const ours = proj?.ours && !out ? ourWeekPointsFor(proj.ours, scoring, p.position) : null;
  const ctx = proj?.ours;
  return {
    projection: r1(p.projection),
    floor: range ? range.floor : null,
    median: range ? range.median : null,
    ceiling: range ? range.ceiling : null,
    sleeperProjection: proj && !out ? r1(sleeperProjectedPoints(proj.stats, scoring, p.position)) : null,
    ourProjection: ours === null ? null : r1(ours),
    sourcesDisagree: proj && !out && ours !== null ? sourceDisagreement(sleeperProjectedPoints(proj.stats, scoring, p.position), ours, p.position)?.note ?? null : null,
    teamImpliedPoints: ctx?.team_total ?? null,
    opponentVsPosition:
      ctx?.opp_vs_pos === null || ctx?.opp_vs_pos === undefined
        ? null
        : `${ctx.opp_vs_pos >= 0 ? "allows" : "holds"} ${p.position}s to ${Math.abs(Math.round(ctx.opp_vs_pos * 100))}% ${ctx.opp_vs_pos >= 0 ? "more" : "fewer"} points than average`,
  };
}

async function loadLeagueBasics(leagueId: string) {
  const [state, league, rosters, users] = await Promise.all([
    fetchNflState(),
    fetchSleeperLeague(leagueId),
    fetchSleeperRosters(leagueId),
    fetchSleeperUsers(leagueId),
  ]);
  if (!rosters.length) throw new UserError(`Sleeper returned no teams for league ${leagueId}.`);
  return { state, league, rosters, users, names: buildManagerNameLookup(users, rosters) };
}

const expectedSlot = (o: TeamOutlook | undefined) => (o ? o.slotOdds.reduce((s, p, i) => s + p * (i + 1), 0) : 0);

// ------------------------------------------------------------------ schemas

const leagueId = z
  .string()
  .optional()
  .describe("Which of your connected leagues: its name or Sleeper league id. Leave empty for your league (the newest one if you have several).");
const team = z
  .string()
  .optional()
  .describe("Team name, Sleeper username or roster id. Leave empty for the user's own team (from the Sleeper username saved with the league).");

const BOOM_BUST_NOTE =
  "boomPct / bustPct = season odds from how players drafted at the same spot at his position really finished in 2020-2025 (boom = top-12 season at his position, top-6 for QB/TE; bust = under half the points players drafted there usually score), moved only by risk tags that held in 5+ of 6 seasons. Risk tags (age, missed time, new team, new head coach) say in their text whether they moved the odds. No source we tested reliably predicts WHICH players boom or bust, and drafting by these odds did not beat ADP in the 4,203-league replay, so present them as risk information, never as predictions, and don't reorder picks by them.";

const WEEK_METHOD =
  "Projection = Sleeper's weekly projection (league scoring) blended with Fantasy Draft Labs' own model (20-35% ours by position), which beat Sleeper alone in all 5 seasons tested (2021-2025). Floor / median / ceiling = 10th / 50th / 90th percentile: 8 in 10 games land between floor and ceiling, half land under the median (below the average because big games pull the average up). Team implied points and opponent-vs-position are context: both are already priced into the projection. sourcesDisagree appears when our model and Sleeper's differ by 2+ points: mention it, as a lean, not a reason to overrule the blend.";

const INSTRUCTIONS = `Fantasy Draft Labs: a chat layer over the user's Sleeper fantasy football league, using the same simulation engine as the Fantasy Draft Labs web app.
All tools are read-only. Nothing here can change anything in Sleeper (no lineup changes, claims, trades or messages); tell the user to make moves in the Sleeper app.
The person signed in with their Fantasy Draft Labs account; tools only reach leagues they connected in the app (call my_leagues to see them). If they have none, send them to the app to connect a Sleeper league.
Teams can be named by team name, Sleeper username or roster id. Leaving 'team' empty means the user's own team when the connector link includes their username.
Data is pulled live from Sleeper on every call. Weekly projections are Sleeper's (rescored with the league's scoring) blended with Fantasy Draft Labs' own model, with a floor / median / ceiling; when giving start/sit or pickup advice, use the range, not only the single number (a safe floor matters when favored, a high ceiling when an underdog). Each response has respondedAt; mention it if timing matters (injury news, Sunday morning). start_sit says whether the team is the underdog, favored or close and labels each change 'more upside' or 'safer floor'; explain that reason, but treat floor vs ceiling as a tie-breaker only (a backtest on 88,000 real team-weeks found no extra wins from benching a clearly higher projection for it). injury_report lists injured players across the league (status, body part, latest NFL practice report, starters at risk); injury fields elsewhere carry the same summary. Late in the season, playoff_plan covers playoff-week pickups, DEF/K streamers, RB handcuffs and blocking pickups against likely playoff opponents. To size up an opponent or any other team in the league, matchup puts two lineups side by side with win odds (and the user's odds against every team this week). For trades: find_trades suggests deals both managers should want, evaluate_trade checks one (with roster drops and counter-offers that even it out), trade_history shows the league's past trades with hindsight. To weigh 'this player or that one' (a pickup vs a player on the roster, trade targets), compare_players puts 2-6 players side by side on points, usage, yards and TDs, projections and rest-of-season schedule. For trash talk, recaps and videos, league_storylines hands you the league's best storylines (plain facts only) plus share-card pictures; the monte prompt gives you the voice. In trash talk, never quote odds, projections, grades or percentages: only records, points, scores, streaks, bench points and trades. On draft day, live_draft follows the Sleeper draft pick by pick: call it again after each pick.
Simulation results (win %, playoff odds, values) come from Monte Carlo runs, so they move by a point or so between calls. Explain the 'why' in plain language and keep numbers rounded.
Each league's rules (keeper count and cost, undrafted penalty, keeper years, draft order and lottery, playoff seeding) come from its League rules page in the app; JandO's are: 1 keeper kept at the round he was drafted (undrafted: next-season ADP round + 2) for one year, snake draft, draft order from a loser bracket plus a Royal Rumble lottery.`;

// ------------------------------------------------------------------ tools

export function registerAppTools(server: McpServer, ctx: UserContext) {
  server.registerTool(
    "my_leagues",
    {
      title: "My connected leagues",
      description: "Lists the leagues this person has connected in Fantasy Draft Labs (name, season, Sleeper league id, their Sleeper username) and their uploaded rankings. Only these leagues can be used.",
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    run(async () => {
      const [leagues, { data: sources }] = await Promise.all([
        myLeagues(ctx),
        ctx.supabase.from("ranking_sources").select("name, created_at").eq("user_id", ctx.userId).order("created_at", { ascending: false }),
      ]);
      return {
        leagues: leagues.map((l) => ({ name: l.name, season: l.season, sleeperLeagueId: l.sleeper_league_id, sleeperUsername: l.sleeper_username })),
        uploadedRankings: (sources ?? []).map((s) => ({ name: s.name, uploaded: s.created_at })),
        connectMoreAt: `${ctx.origin}/connect-sleeper`,
      };
    })
  );

  server.registerTool(
    "league_overview",
    {
      title: "League overview and standings",
      description:
        "The league's settings (scoring, lineup slots, playoffs, keepers, waivers/FAAB, trade deadline), the current NFL week and the standings with every team's name, manager and roster id.",
      inputSchema: { league_id: leagueId },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string }) => {
      const { league: L, id, d } = await resolveLeague(ctx, a.league_id);
      const { state, league, rosters, users, names } = await loadLeagueBasics(id);
      const s = league.settings ?? {};
      const me = d.sleeperUsername ? users.find((u) => u.display_name?.toLowerCase() === d.sleeperUsername!.toLowerCase()) : undefined;
      const standings = rosters
        .map((r) => ({
          ...teamLabel(names, users, r),
          wins: r.settings.wins ?? 0,
          losses: r.settings.losses ?? 0,
          ties: r.settings.ties ?? 0,
          pointsFor: r1((r.settings.fpts ?? 0) + (r.settings.fpts_decimal ?? 0) / 100),
          faabLeft: s.waiver_type === 2 ? (s.waiver_budget || 100) - (r.settings.waiver_budget_used ?? 0) : undefined,
          isUser: !!me && r.owner_id === me.user_id,
        }))
        .sort((x, y) => y.wins - x.wins || y.pointsFor - x.pointsFor);
      return {
        league: { id, name: league.name, season: league.season, status: league.status, teams: rosters.length },
        nfl: { season: state.season, week: currentWeek(state), seasonType: state.season_type },
        settings: {
          scoring: deriveScoringType(league.scoring_settings ?? {}),
          lineupSlots: (league.roster_positions ?? []).filter((p) => p !== "BN"),
          benchSpots: (league.roster_positions ?? []).filter((p) => p === "BN").length,
          playoffTeams: s.playoff_teams,
          playoffStartWeek: s.playoff_week_start,
          keepersPerTeam: s.max_keepers ?? 0,
          waivers: s.waiver_type === 2 ? `FAAB, $${s.waiver_budget || 100} budget` : "rolling/reverse-standings waivers",
          tradeDeadlineWeek: s.trade_deadline,
        },
        userTeam: standings.find((t) => t.isUser)?.team ?? null,
        standings,
      };
    })
  );

  server.registerTool(
    "team_roster",
    {
      title: "Team roster",
      description: "A team's players with position, NFL team, injury status and this week's projection in the league's scoring, plus its record.",
      inputSchema: { league_id: leagueId, team },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string; team?: string }) => {
      const { league: L, id, d } = await resolveLeague(ctx, a.league_id);
      const { state, league, rosters, users, names } = await loadLeagueBasics(id);
      const roster = findRoster(rosters, users, names, a.team, d);
      const week = currentWeek(state);
      const [now, next, injuries] = await Promise.all([
        fetchWeekProjections(state.season, week),
        fetchWeekProjections(state.season, week + 1).catch(() => new Map<string, WeekProjection>()),
        fetchInjuryReport(Number(state.season)),
      ]);
      const scoring = league.scoring_settings ?? {};
      const reserve = new Set(roster.reserve ?? []);
      const taxi = new Set(roster.taxi ?? []);
      const players = (roster.players ?? []).map((pid) => {
        const p = weekPlayer(pid, now.get(pid), scoring);
        const fallback = next.get(pid);
        return {
          name: now.get(pid) ? p.name : fallback?.name ?? pid,
          position: now.get(pid) ? p.position : fallback?.position ?? "?",
          nflTeam: p.team ?? fallback?.team ?? null,
          injuryStatus: p.status ?? fallback?.injuryStatus ?? null,
          injury: injuryForTool(withLiveStatus(injuries.get(pid), now.get(pid) ? p.status : fallback?.injuryStatus)),
          slot: reserve.has(pid) ? "IR" : taxi.has(pid) ? "Taxi" : undefined,
          [`week${week}Projection`]: r1(p.projection),
          [`week${week}Range`]: now.get(pid) ? (({ floor, median, ceiling }) => ({ floor, median, ceiling }))(weekOutlook(p, scoring)) : null,
          opponent: p.opponent,
          note: p.note,
        };
      });
      return {
        week,
        ...teamLabel(names, users, roster),
        record: `${roster.settings.wins}-${roster.settings.losses}${roster.settings.ties ? `-${roster.settings.ties}` : ""}`,
        players,
      };
    })
  );

  server.registerTool(
    "injury_report",
    {
      title: "Injury report",
      description:
        "Injured players on the league's rosters (or one team's): Sleeper's game status (Questionable, Doubtful, Out, IR, PUP, suspended) with body part, the latest official NFL practice report (did not practice / limited / full, via nflverse), whether he is in that team's Sleeper starting lineup this week, and which teams are hit hardest. Use it for lineup checks before kickoff, waiver urgency, and league banter.",
      inputSchema: {
        league_id: leagueId,
        team: team.describe("One team (team name, Sleeper username or roster id). Leave empty for every team in the league."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string; team?: string }) => {
      const { id, d } = await resolveLeague(ctx, a.league_id);
      const { state, rosters, users, names } = await loadLeagueBasics(id);
      const week = currentWeek(state);
      const [projections, injuries, matchups] = await Promise.all([
        fetchWeekProjections(state.season, week).catch(() => new Map<string, WeekProjection>()),
        fetchInjuryReport(Number(state.season)),
        fetchMatchups(id, week),
      ]);
      const teams = a.team ? [findRoster(rosters, users, names, a.team, d)] : rosters;
      const rank = { out: 0, doubtful: 1, questionable: 2 } as Record<string, number>;
      const report = teams.map((r) => {
        const starters = new Set((matchups.find((m) => m.roster_id === r.roster_id)?.starters ?? []).filter((x) => x && x !== "0"));
        const reserve = new Set(r.reserve ?? []);
        const hurt = (r.players ?? [])
          .map((pid) => {
            const proj = projections.get(pid);
            const info: InjuryInfo | null = withLiveStatus(injuries.get(pid), proj ? proj.injuryStatus : undefined);
            if (!info || (!info.status && info.practice?.level === "FP")) return null;
            return {
              player: proj?.name ?? pid,
              position: proj?.position ?? null,
              nflTeam: proj?.team ?? null,
              status: info.status,
              bodyPart: info.bodyPart,
              practice: info.practice ? `${info.practice.level} (week ${info.practice.week})` : null,
              summary: describeInjury(info),
              inStartingLineup: starters.has(pid),
              onIrSlot: reserve.has(pid),
              severity: injurySeverity(info.status),
            };
          })
          .filter((x): x is NonNullable<typeof x> => !!x)
          .sort((x, y) => Number(y.inStartingLineup) - Number(x.inStartingLineup) || (rank[x.severity ?? ""] ?? 3) - (rank[y.severity ?? ""] ?? 3));
        const startersOut = hurt.filter((h) => h.inStartingLineup && h.severity === "out").map((h) => h.player);
        const startersQuestionable = hurt.filter((h) => h.inStartingLineup && (h.severity === "questionable" || h.severity === "doubtful")).map((h) => h.player);
        return { ...teamLabel(names, users, r), startersOut, startersQuestionable, injured: hurt };
      });
      return {
        week,
        teamsHitHardest: [...report]
          .sort((x, y) => y.startersOut.length * 2 + y.startersQuestionable.length - (x.startersOut.length * 2 + x.startersQuestionable.length) || y.injured.length - x.injured.length)
          .slice(0, 3)
          .filter((t) => t.injured.length)
          .map((t) => ({ team: t.team, startersOut: t.startersOut.length, startersQuestionable: t.startersQuestionable.length, injuredOnRoster: t.injured.length })),
        teams: report,
        sources:
          "Game status and body part: Sleeper, live this week. Practice: the NFL's official practice report via nflverse (DNP = did not practice, LP = limited, FP = full); it can lag a day or two, so check the week it names. A starter listed Out still in a Sleeper lineup scores 0: flag it.",
      };
    })
  );

  server.registerTool(
    "start_sit",
    {
      title: "Start/sit advice",
      description:
        "Simulates the team's matchup 6,000 times and returns the lineup most likely to WIN (not just the highest projection), the win chance, whether the team is the underdog / favored / close (and so should lean on ceiling or floor), recommended changes labeled 'more upside' or 'safer floor', close calls and the bench. Same engine as the app's Start/Sit page.",
      inputSchema: { league_id: leagueId, team, week: z.number().int().optional().describe("NFL week. Defaults to the current week.") },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string; team?: string; week?: number }) => {
      const { league: L, id, d } = await resolveLeague(ctx, a.league_id);
      const { state, league, rosters, users, names } = await loadLeagueBasics(id);
      const me = findRoster(rosters, users, names, a.team, d);
      const week = a.week ?? currentWeek(state);
      const [matchups, projections, injuries, games] = await Promise.all([fetchMatchups(id, week), fetchWeekProjections(state.season, week), fetchInjuryReport(Number(state.season)), fetchGameStatus(state.season, week)]);
      const injuryOf = (pid: string, status: string | null | undefined) => injuryForTool(withLiveStatus(injuries.get(pid), status));
      const scoring = league.scoring_settings ?? {};
      const slots = league.roster_positions ?? [];
      const mine = matchups.find((m) => m.roster_id === me.roster_id);
      // Players whose game has kicked off stay where Sleeper locked them and count their real points.
      const roster = (mine?.players ?? me.players ?? []).map((pid) => withGameState(weekPlayer(pid, projections.get(pid), scoring), projections.get(pid)?.team, games, mine));
      const opp = mine?.matchup_id ? matchups.find((m) => m.matchup_id === mine.matchup_id && m.roster_id !== me.roster_id) : undefined;
      if (!opp) return { week, team: names[me.roster_id]?.name, message: `No matchup for this team in week ${week} (bye, or the schedule isn't set).` };
      const oppPlayers = (opp.players ?? []).map((pid) => withGameState(weekPlayer(pid, projections.get(pid), scoring), projections.get(pid)?.team, games, opp));
      const oppSet = (opp.starters ?? []).filter((x) => x && x !== "0");
      const oppStarters: WeeklyPlayer[] = oppSet.length
        ? oppPlayers.filter((p) => oppSet.includes(p.id))
        : bestProjectedLineup(oppPlayers, slots).flatMap((s) => (s.player ? [s.player] : []));
      const advice = startSitAdvice(roster, slots, oppStarters, { sims: 6000, seed: `${id}|${week}`, current: mine?.starters });
      const byId = new Map(roster.map((p) => [p.id, p]));
      const nameOf = (pid: string) => byId.get(pid)?.name ?? pid;
      const starterIds = new Set(advice.lineup.flatMap((s) => (s.player ? [s.player.id] : [])));
      const current = new Set((mine?.starters ?? []).filter((x) => x && x !== "0"));
      await logPredictions(
        ctx.supabase,
        ctx.userId,
        "connector",
        startSitPredictions(
          { sleeperLeagueId: id, season: Number(state.season), week },
          { rosterId: me.roster_id, label: names[me.roster_id]?.name, opponentRosterId: opp.roster_id, set: [...current], started: [...roster, ...oppStarters].some((p) => p.locked) },
          advice
        )
      );
      return {
        week,
        team: names[me.roster_id]?.name,
        opponent: names[opp.roster_id]?.name,
        winPct: r1(advice.winPct),
        projectedScore: r1(advice.myMean),
        opponentProjectedScore: r1(advice.oppMean),
        likelyRange10to90: advice.myRange.map(r1),
        winPctStartingByProjectionAlone: r1(advice.projectedLineupWinPct),
        stance: advice.stance,
        strategy: stanceAdvice(advice.stance, advice.projectedLineupWinPct),
        sleeperLineupMatchesAdvice: current.size === 0 ? null : ![...starterIds].some((x) => !current.has(x)),
        recommendedLineup: advice.lineup.map((s) => {
          const p = s.player ? byId.get(s.player.id) : null;
          return { slot: s.slot, player: p?.name ?? null, nflTeam: p?.team ?? null, opponent: p?.opponent ?? null, status: p?.status ?? null, locked: p ? lockLabel(p) : null, injury: p ? injuryOf(p.id, p.status) : null, ...(p ? weekOutlook(p, scoring) : { projection: 0 }) };
        }),
        changesFromProjectionLineup: advice.changes.map((c) => ({
          start: nameOf(c.in.id),
          over: nameOf(c.out.id),
          slot: c.slot,
          winPctGain: r1(c.winDelta),
          projectionDifference: r1(c.projectionDelta),
          kindOfSwap: STYLE_LABEL[swapStyle(c.out, c.in)],
        })),
        closeCalls: advice.alternatives
          .filter((x) => x.winDelta > -3)
          .slice(0, 6)
          .map((c) => ({ start: nameOf(c.in.id), insteadOf: nameOf(c.out.id), winPctChange: r1(c.winDelta), projectionChange: r1(c.projectionDelta), kindOfSwap: STYLE_LABEL[swapStyle(c.out, c.in)] })),
        bench: roster
          .filter((p) => !starterIds.has(p.id))
          .sort((x, y) => y.projection - x.projection)
          .map((p) => ({ player: p.name, position: p.position, locked: lockLabel(p), ...weekOutlook(p, scoring), injury: injuryOf(p.id, p.status), note: p.note ?? p.status ?? undefined })),
        method: `${WEEK_METHOD} Each player's week is simulated 6,000 times from that range. Opponent uses the lineup set in Sleeper, or their best projected lineup. Out/IR/suspended = 0. Players whose game has kicked off are locked where Sleeper has them (never suggested to move) and count their real points: a finished game counts exactly what he scored, one in progress never less than his points so far. The lineup maximizes the chance to WIN, not projected points: as an underdog it can trade a little projection for ceiling, as a favorite for floor (only when the gain beats simulation noise). It differs from the highest-projected lineup in under 1% of weeks, and on 88,000 real team-weeks (2024-25) those differences won about as often as the highest-projected lineup: treat floor vs ceiling as a tie-breaker.`,
      };
    })
  );

  server.registerTool(
    "matchup",
    {
      title: "Matchup: any two teams side by side",
      description:
        "Puts two teams' lineups for a week side by side, slot by slot: each player's projection with floor / median / ceiling, injury status and lock state, both teams' projected totals with a likely range (10th-90th percentile), and the chance team A wins. Defaults: team A = the user's team, team B = A's real opponent that week, but B can be anyone in the league (a what-if). Also returns A's win chance against every team's current lineup this week (who A would beat). Same projections and simulation as the app's Matchup tab. Use it to size up an opponent or compare against a rival; for which lineup to start, use start_sit.",
      inputSchema: {
        league_id: leagueId,
        team: team.describe("Team A: team name, Sleeper username or roster id. Leave empty for the user's own team."),
        opponent: z.string().optional().describe("Team B: team name, Sleeper username or roster id. Leave empty for team A's real opponent this week."),
        week: z.number().int().optional().describe("NFL week. Defaults to the current week."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string; team?: string; opponent?: string; week?: number }) => {
      const { league: L, id, d } = await resolveLeague(ctx, a.league_id);
      const { rosters, users, names } = await loadLeagueBasics(id);
      const A = findRoster(rosters, users, names, a.team, d);
      const B = a.opponent ? findRoster(rosters, users, names, a.opponent, { sleeperUsername: undefined } as ConnectorDefaults, "opponent") : null;
      const v = await loadMatchupView({ sleeperLeagueId: id, seedPrefix: L.id, sleeperUsername: L.sleeper_username, week: a.week, team: A.roster_id, opponent: B?.roster_id ?? null });
      if (v.kind !== "ready") throw new UserError("Couldn't find that team in the league.");
      const player = (p: MatchupPlayer) => ({
        player: p.name,
        position: p.position,
        nflTeam: p.team,
        opponent: p.opponent,
        projection: r1(p.projection),
        floor: p.floor,
        median: p.median,
        ceiling: p.ceiling,
        locked: lockLabel(p),
        injury: injuryForTool(p.injury),
        note: p.note,
      });
      const side = (s: MatchupSide) => ({
        team: s.name,
        record: s.record,
        lineupSource: s.fromSleeper ? "set in Sleeper" : "nobody set a lineup: best projected lineup",
        projectedTotal: r1(s.mean),
        likelyRange10to90: s.range.map(r1),
        pointsScoredSoFar: r1(s.scoredSoFar),
        starters: s.lineup.map((x) => ({ slot: x.slot, ...(x.player ? player(x.player) : { player: null }) })),
        bench: s.bench.map(player),
      });
      return {
        week: v.week,
        realOpponentThisWeek: v.realOpponentId ? names[v.realOpponentId]?.name ?? null : null,
        whatIf: !!v.b && v.b.rosterId !== v.realOpponentId,
        teamA: side(v.a),
        teamB: v.b ? side(v.b) : null,
        teamAWinPct: v.winPct === null ? null : r1(v.winPct),
        teamAvsEveryone: v.field.map((f) => ({ team: f.name, winPct: r1(f.winPct), projected: `${r1(f.myMean)} vs ${r1(f.theirMean)}`, realOpponent: f.realOpponent })),
        method: `${WEEK_METHOD} Both teams use the lineup set in Sleeper, or their best projected lineup if none is set. Win chance = ${MATCHUP_SIMS.toLocaleString()} simulated weeks of both lineups (same model and seed as start_sit). Players whose game has kicked off count their real points.`,
      };
    })
  );

  server.registerTool(
    "weekly_projections",
    {
      title: "Weekly projections with floor and ceiling",
      description:
        "This week's projection for players, each with a floor / median / ceiling (8 in 10 games land between floor and ceiling), boom odds (a top-12 week at the position, top-6 QB/TE) and bust odds (under half the projection), Sleeper's and Fantasy Draft Labs' own numbers behind the blend, opponent, injury status, team implied points and how the opponent defends the position. Pick players by team (a roster), by name, or ask for the best free agents at a position. Use it for start/sit between specific players, matchup questions and waiver comparisons.",
      inputSchema: {
        league_id: leagueId,
        team: team.describe("A team's roster (team name, Sleeper username or roster id). Leave empty with no players/free_agents for the user's own team."),
        players: z.array(z.string()).optional().describe("Player names to look up (any team or free agents), e.g. [\"Puka Nacua\", \"Jaxon Smith-Njigba\"]."),
        free_agents: z.boolean().optional().describe("true = the best players nobody in the league has rostered."),
        position: z.enum(["QB", "RB", "WR", "TE", "K", "DEF", "FLEX"]).optional().describe("Only this position (FLEX = RB/WR/TE)."),
        week: z.number().int().optional().describe("NFL week. Defaults to the current week. Our own model only covers the current week; other weeks are Sleeper's number with the same kind of range."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string; team?: string; players?: string[]; free_agents?: boolean; position?: string; week?: number }) => {
      const { id, d } = await resolveLeague(ctx, a.league_id);
      const { state, league, rosters, users, names } = await loadLeagueBasics(id);
      const week = a.week ?? currentWeek(state);
      const [projections, injuries] = await Promise.all([fetchWeekProjections(state.season, week), fetchInjuryReport(Number(state.season))]);
      const scoring = league.scoring_settings ?? {};
      const owner = new Map<string, string>();
      for (const r of rosters) for (const pid of r.players ?? []) owner.set(pid, names[r.roster_id]?.name ?? `Team ${r.roster_id}`);
      const posOk = (pos: string) => !a.position || (a.position === "FLEX" ? ["RB", "WR", "TE"].includes(pos) : pos === a.position);
      let ids: string[];
      let scope: string;
      if (a.players?.length) {
        const pool = [...projections.keys()];
        const nameOf = (pid: string) => projections.get(pid)?.name ?? pid;
        ids = a.players.map((w) => {
          const q = normalizePlayerName(w);
          const hits = pool.filter((pid) => normalizePlayerName(nameOf(pid)) === q);
          const partial = hits.length ? hits : pool.filter((pid) => normalizePlayerName(nameOf(pid)).includes(q));
          if (!partial.length) throw new UserError(`No player called "${w}" has a game in week ${week}.`);
          // several matches (e.g. a common last name): the one projected highest
          return partial.sort((x, y) => projectedPoints(projections.get(y)!.stats, scoring, projections.get(y)!.position) - projectedPoints(projections.get(x)!.stats, scoring, projections.get(x)!.position))[0];
        });
        scope = "named players";
      } else if (a.free_agents) {
        ids = [...projections.values()]
          .filter((p) => !owner.has(p.playerId) && posOk(p.position))
          .map((p) => p.playerId);
        scope = "free agents";
      } else {
        const r = findRoster(rosters, users, names, a.team, d);
        ids = (r.players ?? []).filter((pid) => posOk(projections.get(pid)?.position ?? "?"));
        scope = `${names[r.roster_id]?.name ?? `Team ${r.roster_id}`} roster`;
      }
      // What a top-12 week (top-6 QB/TE) takes this week, from everyone's range.
      const boomAt = weekBoomThresholds([...projections.keys()].map((pid) => weekPlayer(pid, projections.get(pid), scoring)));
      const rows = ids
        .map((pid) => weekPlayer(pid, projections.get(pid), scoring))
        .filter((p) => posOk(p.position) || !!a.players?.length)
        .sort((x, y) => y.projection - x.projection)
        .slice(0, a.free_agents ? 25 : 40)
        .map((p) => ({
          player: p.name,
          position: p.position,
          nflTeam: p.team,
          opponent: p.opponent,
          injuryStatus: p.status,
          injury: injuryForTool(withLiveStatus(injuries.get(p.id), p.status)),
          rosteredBy: owner.get(p.id) ?? "free agent",
          ...weekOutlook(p, scoring),
          ...(() => {
            const bb = weekBoomBust(p.projection, p.position, boomAt[p.position]);
            return { boomPct: bb ? Math.round(bb.boom * 100) : null, bustPct: bb ? Math.round(bb.bust * 100) : null };
          })(),
          note: p.note,
        }));
      return {
        week,
        scope,
        boomWeekTakes: Object.fromEntries(Object.entries(boomAt).map(([pos, pts]) => [pos, `${pts} pts`])),
        boomBustNote: "boomPct = chance of a top-12 week at his position (top-6 for QB/TE: at least boomWeekTakes points this week); bustPct = chance he scores under half his projection. Both come from the same calibrated range as floor/ceiling, so they add no new prediction: they restate the range as odds. Use them as tie-breakers like floor vs ceiling.",
        ourModelCoversThisWeek: rows.some((r) => r.ourProjection !== null),
        players: rows,
        method: WEEK_METHOD,
      };
    })
  );

  server.registerTool(
    "waiver_pickups",
    {
      title: "Waiver pickups and FAAB bids",
      description:
        "Ranks free agents by projected starting-lineup points they add to the team over the next weeks (after the cheapest drop), with FAAB bid suggestions based on what winning claims in this league paid for similar players. Same engine as the app's Waivers page. For the fantasy playoffs (handcuffs, DEF/K streamers, blocking pickups), use playoff_plan.",
      inputSchema: {
        league_id: leagueId,
        team,
        position: z.enum(["QB", "RB", "WR", "TE", "K", "DEF", "FLEX"]).optional().describe("Only this position. Leave empty for the best pickups at any position."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string; team?: string; position?: string }) => {
      const { league: L, id, d } = await resolveLeague(ctx, a.league_id);
      const { state, league, rosters, users, names } = await loadLeagueBasics(id);
      const myRoster = findRoster(rosters, users, names, a.team, d);
      const settings = league.settings ?? {};
      const slots = league.roster_positions ?? [];
      const scoring = league.scoring_settings ?? {};
      const week = currentWeek(state);
      const playoffStart = settings.playoff_week_start || 15;
      const playoffRounds = Math.ceil(Math.log2(Math.max(2, settings.playoff_teams || 6)));
      const lastWeek = Math.min(playoffStart + playoffRounds - 1, week + 5);
      const weekNumbers = Array.from({ length: Math.max(1, lastWeek - week + 1) }, (_, i) => week + i);
      const isFaab = settings.waiver_type === 2;
      const budget = settings.waiver_budget || 100;
      const [weekly, claims, injuries] = await Promise.all([
        Promise.all(weekNumbers.map((w) => fetchWeekProjections(state.season, w))),
        isFaab ? loadClaims(id, week, budget, scoring).catch(() => [] as FaabClaim[]) : Promise.resolve([] as FaabClaim[]),
        fetchInjuryReport(Number(state.season)),
      ]);
      const info = new Map<string, WeekProjection>();
      for (const map of weekly) for (const [pid, p] of map) if (!info.has(pid)) info.set(pid, p);
      const weeklyNow = weekly[0] ?? new Map<string, WeekProjection>();
      const weeks: WeekRoster[] = weekly.map((map, i) => ({
        week: weekNumbers[i],
        projections: new Map(
          [...map.values()].map((p) => [p.playerId, p.injuryStatus && WILL_NOT_PLAY.has(p.injuryStatus) ? 0 : projectedPoints(p.stats, scoring, p.position, p.ours, p.espnStats)])
        ),
      }));
      const rostered = new Set(rosters.flatMap((r) => r.players ?? []));
      const reserve = new Set([...(myRoster.reserve ?? []), ...(myRoster.taxi ?? [])]);
      const myPlayers = (myRoster.players ?? []).filter((pid) => !reserve.has(pid)).map((pid) => ({ id: pid, position: info.get(pid)?.position ?? "?" }));
      const rosterFull = myPlayers.length >= slots.filter((s) => s !== "IR" && s !== "TAXI").length;
      const startable = new Set(slots.flatMap((s) => (s === "K" || s === "DEF" ? [s] : SLOT_ELIGIBILITY[s] ?? [])));
      const flex = new Set(slots.filter((s) => s.includes("FLEX")).flatMap((s) => SLOT_ELIGIBILITY[s] ?? []));
      const pos = a.position;
      const inTab = (p: string) => !pos || (pos === "FLEX" ? flex.has(p) : p === pos);
      const total = (pid: string) => weeks.reduce((s, w) => s + (w.projections.get(pid) ?? 0), 0);
      const freeAgents = [...info.values()]
        .filter((p) => !rostered.has(p.playerId) && startable.has(p.position) && inTab(p.position))
        .sort((x, y) => total(y.playerId) - total(x.playerId))
        .slice(0, pos ? 30 : 40)
        .map((p) => ({ id: p.playerId, position: p.position }));
      const pickups = rankPickups(myPlayers, freeAgents, weeks, slots, { rosterFull, limit: pos ? 15 : 12, includeAll: !!pos });
      const others = rosters.filter((r) => r.roster_id !== myRoster.roster_id).map((r) => budget - (r.settings.waiver_budget_used ?? 0));
      const richest = others.length ? Math.max(...others) : 0;
      const ranksNow = positionRanks(weekly[0], scoring);
      const ranksNext = weekly[1] ? positionRanks(weekly[1], scoring) : new Map<string, number>();
      const label = (pid: string) => info.get(pid)?.name ?? pid;
      const bidAdvice = new Map(
        pickups.map((p) => {
          const pi = info.get(p.player.id);
          return [
            p.player.id,
            isFaab
              ? faabBidAdvice(
                  claims,
                  { season: Number(state.season), week, position: pi?.position ?? "?", posRank: ranksNow.get(p.player.id) ?? ranksNext.get(p.player.id) ?? null },
                  { budget, richestOpponentLeft: richest }
                )
              : null,
          ];
        })
      );
      await logPredictions(
        ctx.supabase,
        ctx.userId,
        "connector",
        waiverPredictions(
          { sleeperLeagueId: id, season: Number(state.season), week },
          myRoster.roster_id,
          pickups.map((p) => ({
            playerId: p.player.id,
            name: info.get(p.player.id)?.name,
            position: info.get(p.player.id)?.position,
            weekProjection: weeks[0]?.projections.get(p.player.id) ?? 0,
            netPoints: p.netPoints,
            bids: bidAdvice.get(p.player.id)?.bids ?? null,
          }))
        )
      );
      return {
        team: names[myRoster.roster_id]?.name,
        weeksCovered: `${weekNumbers[0]}-${weekNumbers[weekNumbers.length - 1]}`,
        faab: isFaab
          ? { left: budget - (myRoster.settings.waiver_budget_used ?? 0), budget, mostAnyOtherTeamHasLeft: richest, pastWinningClaimsUsed: claims.filter((c) => c.won).length }
          : null,
        pickups: pickups.map((p) => {
          const pi = info.get(p.player.id);
          const advice = bidAdvice.get(p.player.id) ?? null;
          return {
            player: label(p.player.id),
            position: pi?.position,
            nflTeam: pi?.team ?? null,
            injuryStatus: pi?.injuryStatus ?? null,
            injury: injuryForTool(withLiveStatus(injuries.get(p.player.id), pi?.injuryStatus)),
            projectedPointsOverWindow: r1(total(p.player.id)),
            thisWeek: info.get(p.player.id) && weeklyNow.get(p.player.id)
              ? (({ projection, floor, median, ceiling }) => ({ projection, floor, median, ceiling }))(weekOutlook(weekPlayer(p.player.id, weeklyNow.get(p.player.id), scoring), scoring))
              : null,
            netStarterPointsAdded: r1(p.netPoints),
            weeksHeWouldStart: p.weeksStarting,
            drop: p.drop ? { player: label(p.drop.player.id), pointsLost: r1(p.drop.pointsLost) } : null,
            faabBids: advice
              ? {
                  bids: advice.bids.map((b) => ({ chanceToWin: `${Math.round(b.confidence * 100)}%`, dollars: b.dollars })),
                  sureWin: advice.guaranteed,
                  roughEstimate: advice.effectiveSample < 4,
                  similarPastWins: advice.comparables.slice(0, 3).map((c) => `${c.name ?? "?"} (${c.position}${c.posRank ? ` #${c.posRank}` : ""}) $${c.bid}, wk ${c.week} ${c.season}`),
                }
              : null,
          };
        }),
        method:
          "Points added to the best starting lineup each week (Sleeper's weekly projections in league scoring, blended with our own model for the current week; thisWeek has the floor / median / ceiling), minus the drop that costs least. Bids: what winning claims in this league paid for comparable players (same position, similar projected rank, recent weeks weigh more). 'Sure win' = $1 more than any other team has left.",
      };
    })
  );

  server.registerTool(
    "playoff_plan",
    {
      title: "Playoff waiver plan",
      description:
        "Waiver moves for the fantasy playoffs: free agents ranked by points they add to the team's lineup in the playoff weeks only (soft playoff matchups rise), DEF and K streamers for each playoff week vs what the team has, backup RBs (handcuffs) behind the team's starting RBs and whether they're available, and 'blocking' pickups: free agents the team's likely playoff opponents would start against it, weighted by the chance of meeting each opponent in each round. Also the chance of facing each team by round.",
      inputSchema: { league_id: leagueId, team },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string; team?: string }) => {
      const { league: L, id, d } = await resolveLeague(ctx, a.league_id);
      const { rosters, users, names } = await loadLeagueBasics(id);
      const me = findRoster(rosters, users, names, a.team, d);
      const plan = await buildPlayoffPlan(id, me.roster_id, await fetchSavedRules(ctx.supabase, L.id));
      return {
        ...plan,
        method:
          "Playoff weeks use Sleeper's projections for those weeks (league scoring), which already account for the opponent. Pickups: points added to the best starting lineup in the playoff weeks, after the cheapest drop. Handcuffs: next RB on Sleeper's depth chart behind each RB the team starts in the playoffs (his projection assumes the starter plays; it jumps if the starter is out). Blocking: for each free agent, the points he'd add to each other team's lineup in the weeks it could play this team, times the chance they meet in that round (2,000 simulated seasons, same seeding rules as season_outlook). A $0 FAAB bid still works when no one else bids; free agents can be added after waivers clear. Nothing here changes Sleeper.",
      };
    })
  );

  server.registerTool(
    "season_outlook",
    {
      title: "Playoff, title and draft-slot odds",
      description:
        "Plays out the rest of the regular season on the real schedule, the playoffs, the loser bracket and the Royal Rumble draft lottery 3,000 times. Returns every team's playoff %, title %, expected wins and next year's draft-slot odds.",
      inputSchema: { league_id: leagueId },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string }) => {
      const { league: L, id, d } = await resolveLeague(ctx, a.league_id);
      const model = await loadSeasonModel(id, `${id}|outlook`, await fetchSavedRules(ctx.supabase, L.id));
      if (!model.inSeason) return { message: "The fantasy season is over or hasn't started, so there's nothing left to simulate.", week: model.week };
      const outlooks = simulateRestOfSeason(model.teams, model.simOptions);
      await logPredictions(
        ctx.supabase,
        ctx.userId,
        "connector",
        outlookPredictions({ sleeperLeagueId: id, season: Number(model.state.season), week: model.week }, outlooks, (rid) => model.names[Number(rid)]?.name)
      );
      const teams = outlooks
        .map((o) => {
          const r = model.rosters.find((x) => String(x.roster_id) === o.id)!;
          return {
            ...teamLabel(model.names, model.users, r),
            record: `${r.settings.wins}-${r.settings.losses}${r.settings.ties ? `-${r.settings.ties}` : ""}`,
            playoffPct: r1(o.playoffPct),
            titlePct: r1(o.champPct),
            expectedWins: r1(o.meanWins),
            expectedDraftSlot: r1(expectedSlot(o)),
            firstPickPct: r1((o.slotOdds[0] ?? 0) * 100),
            projectedStarterPointsRestOfSeason: Math.round(o.starterPoints),
          };
        })
        .sort((x, y) => y.titlePct - x.titlePct || y.playoffPct - x.playoffPct);
      return {
        week: model.week,
        draftSeason: model.draftSeason,
        teams,
        method:
          "Every team starts its best projected lineup each week (Sleeper weekly projections in league scoring). Playoffs seeded by record then points. Draft order: loser bracket then Royal Rumble lottery (worst odds enters first, plus 3 random wrestlers).",
      };
    })
  );

  server.registerTool(
    "evaluate_trade",
    {
      title: "Trade calculator",
      description:
        "Evaluates a trade (players and next year's draft picks) by simulating the rest of the season with and without it, on the same simulated seasons. Returns both teams' title %, playoff %, starter points, draft-slot, pick value and best-keeper value before and after, plus one overall number. Same engine as the app's Trade page.",
      inputSchema: {
        league_id: leagueId,
        team: team.describe("The user's side of the trade. Leave empty for the user's own team."),
        partner: z.string().describe("The other team: team name, Sleeper username or roster id."),
        give_players: z.array(z.string()).default([]).describe("Player names the user's team sends."),
        get_players: z.array(z.string()).default([]).describe("Player names the partner sends."),
        give_picks: z
          .array(z.object({ round: z.number().int().min(1), original_team: z.string().optional().describe("Whose pick it originally was, if not the user's own.") }))
          .default([])
          .describe("Next year's draft picks the user's team sends."),
        get_picks: z
          .array(z.object({ round: z.number().int().min(1), original_team: z.string().optional().describe("Whose pick it originally was, if not the partner's own.") }))
          .default([])
          .describe("Next year's draft picks the partner sends."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(
      async (a: {
        league_id?: string;
        team?: string;
        partner: string;
        give_players: string[];
        get_players: string[];
        give_picks: { round: number; original_team?: string }[];
        get_picks: { round: number; original_team?: string }[];
      }) => {
        const { league: L, id, d } = await resolveLeague(ctx, a.league_id);
        const [model, tradedPicks] = await Promise.all([loadSeasonModel(id, `${id}|trade`, await fetchSavedRules(ctx.supabase, L.id)), fetchTradedPicks(id)]);
        const { rosters, users, names, info, teams, simOptions, keepers, draftRounds, keptThisYear, draftedRound } = model;
        const me = findRoster(rosters, users, names, a.team, d);
        const them = findRoster(rosters, users, names, a.partner, {}, "trade partner");
        if (me.roster_id === them.roster_id) throw new UserError("Both sides of the trade are the same team.");
        const teamName = (rid: number) => names[rid]?.name ?? `Team ${rid}`;
        const nameOf = (pid: string) => info.get(pid)?.name ?? pid;
        const teamA = teams.find((t) => t.id === String(me.roster_id))!;
        const teamB = teams.find((t) => t.id === String(them.roster_id))!;
        const give = matchPlayers(a.give_players, teamA.players.map((p) => p.id), nameOf, teamName(me.roster_id));
        const get = matchPlayers(a.get_players, teamB.players.map((p) => p.id), nameOf, teamName(them.roster_id));

        const draftSeason = model.draftSeason;
        const pickOwner = new Map<string, number>();
        for (const r of rosters) for (let round = 1; round <= draftRounds; round++) pickOwner.set(`${round}-${r.roster_id}`, r.roster_id);
        for (const t of tradedPicks) if (Number(t.season) === draftSeason && t.round <= draftRounds) pickOwner.set(`${t.round}-${t.roster_id}`, t.owner_id);
        const picksOf = (rid: number) => [...pickOwner].filter(([, o]) => o === rid).map(([k]) => k);
        const resolvePick = (p: { round: number; original_team?: string }, owner: SleeperRoster) => {
          const owned = picksOf(owner.roster_id).filter((k) => Number(k.split("-")[0]) === p.round);
          if (p.original_team) {
            const orig = findRoster(rosters, users, names, p.original_team, {}, "original team");
            const k = `${p.round}-${orig.roster_id}`;
            if (!owned.includes(k)) throw new UserError(`${teamName(owner.roster_id)} doesn't own ${teamName(orig.roster_id)}'s ${draftSeason} round ${p.round} pick.`);
            return k;
          }
          const own = `${p.round}-${owner.roster_id}`;
          if (owned.includes(own)) return own;
          if (owned.length === 1) return owned[0];
          throw new UserError(`${teamName(owner.roster_id)} owns ${owned.length === 0 ? "no" : "several"} ${draftSeason} round ${p.round} picks${owned.length ? `; say whose (original_team)` : ""}.`);
        };
        const pgive = a.give_picks.map((p) => resolvePick(p, me));
        const pget = a.get_picks.map((p) => resolvePick(p, them));
        if (give.length + get.length + pgive.length + pget.length === 0) throw new UserError("The trade is empty: name at least one player or pick.");

        const trade = { teamA: teamA.id, teamB: teamB.id, aGives: give, bGives: get };
        const rosterLimit = { size: model.slots.filter((s) => s !== "IR" && s !== "TAXI").length || 99, valueOf: (pid: string) => [...model.regularWeeks, ...model.playoffWeeks].reduce((s, w) => s + (w.projections.get(pid) ?? 0), 0) };
        const evaluation = evaluateTrade(teams, trade, { ...simOptions, seed: `${id}|${model.week}` }, rosterLimit);
        const before = new Map(evaluation.league.map((s) => [s.id, s.before]));
        const after = new Map(evaluation.league.map((s) => [s.id, s.after]));
        const pickValueOf = (k: string, odds: Map<string, TeamOutlook>) => {
          const [round, from] = k.split("-").map(Number);
          const o = odds.get(String(from));
          return o ? expectedPickValue(o.slotOdds, round, keepers) : 0;
        };
        const pickTotal = (ks: string[], odds: Map<string, TeamOutlook>) => ks.reduce((s, k) => s + pickValueOf(k, odds), 0);
        const nextSeasonValue = makeNextSeasonValue([...model.regularWeeks, ...model.playoffWeeks], (pid) => info.get(pid)?.position ?? "?", model.slots, rosters.length, model.ageOf);
        const bestKeeper = (t: LeagueTeam | undefined, odds: Map<string, TeamOutlook>) => {
          let best = { value: 0, id: null as string | null, round: 0 };
          const o = t && odds.get(t.id);
          if (!t || !o) return best;
          for (const p of t.players) {
            if (!canKeep(model.rules, draftedRound.get(p.id), keptThisYear.has(p.id))) continue;
            const round = keeperCostRound(draftedRound.get(p.id), nextSeasonValue(p.id), draftRounds, model.rules, keptThisYear.has(p.id));
            const value = keeperSurplus(nextSeasonValue(p.id), expectedPickValue(o.slotOdds, round, keepers));
            if (value > best.value) best = { value, id: p.id, round };
          }
          return best;
        };
        const traded = applyTrade(teams, trade, rosterLimit);
        const side = (rid: number, myPicks: string[], out: string[], inn: string[]) => {
          const b = before.get(String(rid))!;
          const af = after.get(String(rid))!;
          const kb = bestKeeper(teams.find((t) => t.id === String(rid)), before);
          const ka = bestKeeper(traded.find((t) => t.id === String(rid)), after);
          const pb = pickTotal(myPicks, before);
          const pa = pickTotal([...myPicks.filter((k) => !out.includes(k)), ...inn], after);
          const row = (x: number, y: number) => ({ before: r1(x), after: r1(y), change: r1(y - x) });
          const starter = af.starterPoints - b.starterPoints;
          const future = pa - pb + (ka.value - kb.value);
          return {
            team: teamName(rid),
            titlePct: row(b.champPct, af.champPct),
            playoffPct: row(b.playoffPct, af.playoffPct),
            starterPointsRestOfSeason: row(b.starterPoints, af.starterPoints),
            starterPointsPlayoffWeeks: row(b.playoffStarterPoints, af.playoffStarterPoints),
            expectedDraftSlot: row(expectedSlot(b), expectedSlot(af)),
            draftPickValue: row(pb, pa),
            bestKeeper: {
              before: kb.id ? `${nameOf(kb.id)} (round ${kb.round}), value ${r1(kb.value)}` : "nobody worth keeping",
              after: ka.id ? `${nameOf(ka.id)} (round ${ka.round}), value ${r1(ka.value)}` : "nobody worth keeping",
              change: r1(ka.value - kb.value),
            },
            overallNetInStarterPoints: r1(starter + future / DEFAULT_PICK_RATE),
          };
        };
        const pickLabel = (k: string) => {
          const [round, from] = k.split("-").map(Number);
          return `${draftSeason} round ${round} (${teamName(from)}'s)`;
        };
        const deadline = (model.settings as Record<string, number>).trade_deadline;
        const you = side(me.roster_id, picksOf(me.roster_id), pgive, pget);
        const partner = side(them.roster_id, picksOf(them.roster_id), pget, pgive);
        const tradeCtx = buildTradeContext({
          teams,
          weeks: [...model.regularWeeks, ...model.playoffWeeks],
          slots: model.slots,
          keepers,
          draftRounds,
          rules: model.rules,
          keptThisYear,
          draftedRound,
          nextSeasonValue,
          keeperCostRound,
          outlooks: before,
          pickOwner: new Map([...pickOwner].map(([k, o]) => [k, String(o)])),
        });
        const full = { ...trade, aPicks: pgive, bPicks: pget };
        const worth = tradeWorth(tradeCtx, full);
        const itemName = (c: { item: string; kind: "player" | "pick" | "swap"; swapFor?: string }) =>
          c.kind === "swap" ? `${pickLabel(c.item)} swapped for ${pickLabel(c.swapFor!)}` : c.kind === "pick" ? pickLabel(c.item) : nameOf(c.item);
        const counters = counterOffers(tradeCtx, full).map((c) => ({
          [c.from === "a" ? "youAdd" : "partnerAdds"]: itemName(c),
          priceGapAfter: r1(c.worth.a.market),
          worthToYouAfter: r1(c.worth.a.worth),
          worthToPartnerAfter: r1(c.worth.b.worth),
        }));
        await logPredictions(ctx.supabase, ctx.userId, "connector", [
          tradePrediction(
            { sleeperLeagueId: id, season: Number(model.state.season), week: model.week },
            {
              key: [me.roster_id, ...give, ...pgive, "for", them.roster_id, ...get, ...pget].join(","),
              label: `${teamName(me.roster_id)} sends ${[...give.map(nameOf), ...pgive.map(pickLabel)].join(", ") || "nothing"}; gets ${[...get.map(nameOf), ...pget.map(pickLabel)].join(", ") || "nothing"}`,
              details: { you, partner },
            }
          ),
        ]);
        return {
          trade: {
            [teamName(me.roster_id)]: { sends: [...give.map(nameOf), ...pgive.map(pickLabel)] },
            [teamName(them.roster_id)]: { sends: [...get.map(nameOf), ...pget.map(pickLabel)] },
          },
          tradeDeadlinePassed: deadline ? model.week > deadline : false,
          you,
          partner,
          fairness: {
            worthToYou: r1(worth.a.worth),
            worthToPartner: r1(worth.b.worth),
            priceGapForYou: r1(worth.a.market),
            verdict: counters.length === 0 ? "fair price" : worth.a.market > 0 ? "you get a bargain" : "the partner gets a bargain",
            rosterDrops: {
              you: worth.a.dropped.map(nameOf),
              partner: worth.b.dropped.map(nameOf),
            },
            counterOffers: counters,
          },
          method: `3,000 simulated rests-of-season with and without the trade (same random draws). Pick value = what a player taken in that round scored above a replacement starter the next year (2018-2025, half PPR), adjusted for ${keepers} keeper(s) per team and averaged over the original team's draft-slot odds (loser bracket + Royal Rumble). 'overallNetInStarterPoints' adds this season's starter points to next year's pick + keeper value converted at ${DEFAULT_PICK_RATE} pick points per starter point (this league's deadline-deal going rate). A team that ends up over its roster limit drops its lowest-projected players (rosterDrops), and the numbers count that. 'fairness.worthToYou/ToPartner' = what the deal does for each team (starter points this season plus next year's picks and keeper at the going rate, this season counted at a quarter for a team out of the title race). 'priceGapForYou' = market value you get minus what you give, in starter points: a player is priced at the most any contender would gain from him (rest-of-season starter points + keeper value), picks at the going rate; 0 = fair price. counterOffers bring it to a fair price with one addition: a player, a pick, or a pick swap (your earlier pick for their later one, the way this league's deadline deals usually work).`,
        };
      }
    )
  );

  server.registerTool(
    "draft_picks",
    {
      title: "Next year's draft picks",
      description: "Every team's (or one team's) picks in next year's draft after trades, with each pick's value given the original team's draft-slot odds.",
      inputSchema: { league_id: leagueId, team: z.string().optional().describe("Only this team. Leave empty for every team.") },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string; team?: string }) => {
      const { league: L, id, d } = await resolveLeague(ctx, a.league_id);
      const [model, tradedPicks] = await Promise.all([loadSeasonModel(id, `${id}|picks`, await fetchSavedRules(ctx.supabase, L.id)), fetchTradedPicks(id)]);
      const { rosters, users, names, draftRounds, keepers, draftSeason } = model;
      const n = rosters.length;
      const outlooks = model.inSeason ? simulateRestOfSeason(model.teams, model.simOptions) : null;
      const uniform = Array.from({ length: n }, () => 1 / n);
      const oddsFor = (rid: number) => outlooks?.find((o) => o.id === String(rid))?.slotOdds ?? uniform;
      const owner = new Map<string, number>();
      for (const r of rosters) for (let round = 1; round <= draftRounds; round++) owner.set(`${round}-${r.roster_id}`, r.roster_id);
      for (const t of tradedPicks) if (Number(t.season) === draftSeason && t.round <= draftRounds) owner.set(`${t.round}-${t.roster_id}`, t.owner_id);
      const only = a.team ? findRoster(rosters, users, names, a.team, d) : null;
      const out = rosters
        .filter((r) => !only || r.roster_id === only.roster_id)
        .map((r) => {
          const mine = [...owner].filter(([, o]) => o === r.roster_id).map(([k]) => k.split("-").map(Number) as [number, number]);
          mine.sort((x, y) => x[0] - y[0] || x[1] - y[1]);
          return {
            team: names[r.roster_id]?.name,
            picks: mine.map(([round, from]) => ({
              round,
              originalTeam: from === r.roster_id ? "own" : names[from]?.name,
              value: r1(expectedPickValue(oddsFor(from), round, keepers)),
            })),
            totalValue: r1(mine.reduce((s, [round, from]) => s + expectedPickValue(oddsFor(from), round, keepers), 0)),
          };
        });
      return {
        draftSeason,
        rounds: draftRounds,
        teams: out,
        method: "Value = average points above a replacement starter at his position that players from that round scored the next season (2018-2025), adjusted for keepers, averaged over the original team's draft-slot odds.",
      };
    })
  );

  server.registerTool(
    "keeper_rankings",
    {
      title: "Keeper rankings",
      description:
        "Ranks keeper options by surplus: projected next-season value above a replacement starter (RBs and WRs adjusted for age from backtested 2018-2025 age curves; likelyRoundRange is the middle half of outcomes) minus the value of the pick he'd cost (round drafted this year; undrafted = ADP round + 2), using each team's draft-slot odds and traded picks. Same engine as the app's Keeper Rankings page. Also lists the keepers saved on the app's Keepers page (savedAsKeeper marks them).",
      inputSchema: {
        league_id: leagueId,
        team: z.string().optional().describe("Only this team's options. Leave empty for the whole league's best keepers."),
        limit: z.number().int().min(1).max(50).optional().describe("How many to return (default 5 per team, or 15 league-wide)."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string; team?: string; limit?: number }) => {
      const { league: L, id, d } = await resolveLeague(ctx, a.league_id);
      const [model, tradedPicks, saved] = await Promise.all([loadSeasonModel(id, `${id}|keepers`, await fetchSavedRules(ctx.supabase, L.id)), fetchTradedPicks(id), savedKeepers(ctx, L.id)]);
      const savedFor = new Set(saved.map((k) => `${k.sleeper_user_id ?? k.manager_name}|${normalizePlayerName(k.player_name)}`));
      const { rosters, users, names, draftSeason } = model;
      const n = rosters.length;
      const outlooks = model.inSeason ? simulateRestOfSeason(model.teams, model.simOptions) : null;
      const uniform = Array.from({ length: n }, () => 1 / n);
      const oddsFor = (rid: number) => outlooks?.find((o) => o.id === String(rid))?.slotOdds ?? uniform;
      const pickOwner = new Map<string, number>();
      for (const t of tradedPicks) if (Number(t.season) === draftSeason) pickOwner.set(`${t.round}-${t.roster_id}`, t.owner_id);
      const ownsRound = (rid: number, round: number) => (pickOwner.get(`${round}-${rid}`) ?? rid) === rid;
      const rankings = buildKeeperRankings(model, oddsFor, ownsRound);
      const pickLabel = (pick: number) => {
        const round = Math.floor((pick - 0.5) / n) + 1;
        const inRound = Math.min(n, Math.max(1, Math.round(pick - (round - 1) * n)));
        return `${round}.${String(inRound).padStart(2, "0")}`;
      };
      const shape = (i: ReturnType<typeof rankings.get> extends (infer T)[] | undefined ? T : never) => ({
        player: i.name,
        position: i.position,
        nflTeam: i.team,
        team: names[i.rosterId]?.name,
        keepRound: i.costRound,
        costPick: i.costPick ? `about ${pickLabel(i.costPick)}` : "team doesn't own that pick",
        undrafted: i.undrafted,
        nextSeasonValue: r1(i.value),
        playsLikeRound: i.valueRound,
        likelyRoundRange: `${i.roundRange[0]}-${i.roundRange[1]}`,
        age: i.age === null ? null : Math.floor(i.age),
        ageAdjustment: r1(i.ageFactor),
        surplus: r1(i.surplus),
        band: i.band,
        reason: i.reason,
        savedAsKeeper: savedFor.has(`${model.rosters.find((r) => r.roster_id === i.rosterId)?.owner_id ?? names[i.rosterId]?.name}|${normalizePlayerName(i.name)}`),
      });
      const savedKeeperList = saved.map((k) => ({ team: k.manager_name, player: k.player_name, round: k.round }));
      if (a.team) {
        const r = findRoster(rosters, users, names, a.team, d);
        return { draftSeason, keepersPerTeam: model.keepers, savedKeepers: savedKeeperList, team: names[r.roster_id]?.name, options: (rankings.get(r.roster_id) ?? []).slice(0, a.limit ?? 5).map(shape) };
      }
      const all = [...rankings.values()].flat().sort((x, y) => y.surplus - x.surplus);
      return {
        draftSeason,
        keepersPerTeam: model.keepers,
        savedKeepers: savedKeeperList,
        bestKeeperPerTeam: [...rankings].map(([rid, items]) => ({ team: names[rid]?.name, best: items[0] && items[0].surplus > 0 ? shape(items[0]) : null })),
        topLeagueWide: all.slice(0, a.limit ?? 15).map(shape),
      };
    })
  );

  server.registerTool(
    "my_rankings",
    {
      title: "My uploaded rankings",
      description: "Reads the person's uploaded draft rankings from the app: the top of the list, one position, or where specific players are ranked.",
      inputSchema: {
        rankings: z.string().optional().describe("Name of the uploaded ranking. Leave empty for the newest."),
        position: z.enum(["QB", "RB", "WR", "TE", "K", "DEF"]).optional(),
        players: z.array(z.string()).optional().describe("Look up these players' ranks."),
        limit: z.number().int().min(1).max(300).optional().describe("How many rows (default 50)."),
      },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    run(async (a: { rankings?: string; position?: string; players?: string[]; limit?: number }) => {
      const r = await pickRankings(ctx, a.rankings);
      if (!r) return { message: "No uploaded rankings yet. Upload one on the Rankings page in the app." };
      const rows = [...r.entries]
        .sort((x, y) => (x.rank ?? x.adp ?? 1e9) - (y.rank ?? y.adp ?? 1e9))
        .map((e) => ({ rank: e.rank, adp: e.adp, player: e.player_name_clean, position: (e.position ?? "").replace(/\d+$/, ""), team: e.team }));
      if (a.players?.length) {
        return {
          rankings: r.name,
          players: a.players.map((name) => {
            const q = normalizePlayerName(name);
            const hit = rows.find((x) => normalizePlayerName(x.player) === q) ?? rows.find((x) => normalizePlayerName(x.player).includes(q));
            return hit ?? { player: name, rank: null, note: "Not in this ranking" };
          }),
        };
      }
      const filtered = a.position ? rows.filter((x) => x.position.toUpperCase().replace("DST", "DEF") === a.position) : rows;
      return { rankings: r.name, otherUploads: r.all.filter((x) => x !== r.name), total: filtered.length, rows: filtered.slice(0, a.limit ?? 50) };
    })
  );

  server.registerTool(
    "draft_plan",
    {
      title: "Draft plan",
      description:
        "Builds a pick-by-pick plan for next year's draft: simulates many full drafts in the league's exact setup (keepers, traded picks, draft-slot odds, each manager's past drafting habits) for several opening strategies, picks the one that leaves the best roster and lists who is usually there at each pick. Takes 10-40 seconds. Uses the person's uploaded rankings (newest by default) for the order players come off the board, and the keepers saved on the app's Keepers page (other teams get their best projected keeper). Also returns the top of the draft board with each player's tier and draft flags (last-season signals; tie-breakers only).",
      inputSchema: {
        league_id: leagueId,
        team,
        draft_slot: z.number().int().min(1).optional().describe("Assume this draft slot (1 = first pick). Leave empty to use the league's real order if set, else the likeliest slot."),
        depth: z.enum(["quick", "standard"]).optional().describe("quick = 30 drafts per strategy (default), standard = 60."),
        rankings: z.string().optional().describe('Name of an uploaded ranking to use. Leave empty for the newest upload; "none" for market order.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string; team?: string; draft_slot?: number; depth?: "quick" | "standard"; rankings?: string }) => {
      const { league: L, id, d } = await resolveLeague(ctx, a.league_id);
      const [saved, ranking] = await Promise.all([savedKeepers(ctx, L.id), pickRankings(ctx, a.rankings)]);
      const setup = await buildDraftRoomSetup({
        sleeperLeagueId: id,
        seed: `${L.id}|draft-room`,
        leagueName: L.name,
        sleeperUsername: d.sleeperUsername,
        savedKeepers: saved,
        rankings: ranking ? { name: ranking.name, entries: ranking.entries } : null,
        rules: await fetchSavedRules(ctx.supabase, L.id),
      });
      const [users, rosters] = await Promise.all([fetchSleeperUsers(id), fetchSleeperRosters(id)]);
      const names = buildManagerNameLookup(users, rosters);
      const myTeam = !a.team && setup.userTeam ? setup.userTeam : String(findRoster(rosters, users, names, a.team, d).roster_id);
      const n = setup.teams.length;
      const odds = setup.slotOdds[setup.teams.findIndex((t) => t.id === myTeam)] ?? [];
      const likeliest = odds.length ? odds.indexOf(Math.max(...odds)) + 1 : 1;
      const slot = setup.realOrder ? setup.realOrder.indexOf(myTeam) + 1 : Math.min(n, a.draft_slot ?? likeliest);
      const planSetup: PlanSetup = {
        players: setup.players,
        keepers: setup.keepers,
        teams: setup.teams.map((t) => t.id),
        slotOdds: setup.slotOdds,
        realOrder: setup.realOrder,
        pickOwners: setup.pickOwners,
        profiles: setup.profiles,
        slots: setup.slots,
        rounds: setup.rounds,
        replacement: setup.replacement,
        userTeam: myTeam,
        userSlot: setup.realOrder ? null : slot,
      };
      const runs = a.depth === "standard" ? 60 : 30;
      const plan = summarizeDraftPlan(
        planSetup,
        PLAN_STRATEGIES.map((strategy) => ({ strategy, runs: runStrategy(planSetup, strategy, runs, `${myTeam}|${slot}`) }))
      );
      const teamName = (tid: string) => setup.teams.find((t) => t.id === tid)?.name ?? tid;
      return {
        draftSeason: setup.draftSeason,
        team: teamName(myTeam),
        draftSlot: slot,
        draftSlotSource: setup.realOrder ? "Sleeper's real draft order" : a.draft_slot ? "chosen" : "likeliest slot from the season sim + Royal Rumble",
        rankingsUsed: setup.rankings ? `${setup.rankings.name} (${setup.rankings.matched} matched, ${setup.rankings.added} added)` : "market order (no uploaded rankings)",
        otherUploadedRankings: ranking?.all.filter((x) => x !== ranking.name) ?? [],
        keepersAssumed: setup.keepers.map((k) => ({ team: teamName(k.teamId), player: k.player.name, round: k.round, source: k.source })),
        managerHistorySeasons: setup.historySeasons,
        strategies: plan.strategies.map((s) => {
          const past = s.id === "best-fit" ? null : strategyTrackRecord(s.id, slot, n);
          return {
            strategy: s.label, avgPointsPerWeek: r1(s.mean), worst10pct: r1(s.downside), avgFinishRank: r1(s.finish), top3Pct: Math.round(s.top3 * 100),
            pastSeasonsVsBestFit: past ? `${past.pts >= 0 ? "+" : ""}${Math.round(past.pts)} pts/season, ahead in ${past.seasonsAhead} of ${past.seasons} seasons` : null,
          };
        }),
        pastSeasonsNote: "Reality check from real 2018-2025 seasons (10-team half-PPR, similar draft slot, no waivers): RB-first starts beat best fit most often from early picks; WR-first and an early QB lagged. One season is mostly luck, so it doesn't change the ranking.",
        bestStrategy: plan.best.label,
        picks: plan.rows.map((row) => ({
          pick: `${row.round}.${String(row.overall - (row.round - 1) * n).padStart(2, "0")}`,
          overall: row.overall,
          positions: row.positions.slice(0, 3).map((p) => `${p.position} ${Math.round(p.share * 100)}%`),
          usualTargets: row.targets.map((t) => `${t.player.name} (${t.player.position}${t.player.tier ? ` tier ${t.player.tier}` : ""}, taken ${Math.round(t.share * 100)}%, there ${Math.round(t.available * 100)}%)`),
          likelyStillThere: row.likelyThere.map((x) => `${x.player.name} (${x.player.position}, ${Math.round(x.available * 100)}%)`),
          pivot: row.pivot,
        })),
        draftsSimulatedPerStrategy: plan.runs,
        board: setup.players.slice(0, 60).map((p) => ({
          rank: p.rank,
          player: p.name,
          position: p.position,
          team: p.team,
          tier: p.tier ?? null,
          boomPct: p.boomBust ? Math.round(p.boomBust.boom * 100) : null,
          bustPct: p.boomBust ? Math.round(p.boomBust.bust * 100) : null,
          flags: (p.signals ?? []).map((s) => `${s.tone === "good" ? "+" : "-"} ${s.label}: ${s.why}`),
          injury: injuryForTool(p.injury),
        })),
        boardNote: `Tier = players at a position who project about the same; between them, take the one the roster needs. Flags are last-season signals and ADP price fixes that held in 5-6 of 6 past seasons but are small (about 0.5-2.5 pts/game) and did not beat the draft price when combined, so they never change the order: use them to explain picks and break ties inside a tier. ${BOOM_BUST_NOTE}`,
      };
    })
  );

  server.registerTool(
    "draft_slots",
    {
      title: "Best draft slot",
      description:
        "Which draft slot (pick 1 to the last pick) is best for this team next year, for when the draft lottery lets the person choose their slot (in JandO the Royal Rumble winner chooses first, then the next finisher, and so on, so give a full order of preference). For every slot it simulates many full drafts in the league's exact setup: each team's likely keeper is off the board and uses up the pick in his keeper round (saved keepers from the app's Keepers page, else each team's best projected keeper), traded picks, and opponents drafting with their real habits. It tries the main RB/WR openings at each slot and reports the starting lineup you usually end up with, its projected points per week as a range, how far behind the best slot each one is (with a margin), and the position to take at each pick. Takes 15-50 seconds.",
      inputSchema: {
        league_id: leagueId,
        team,
        depth: z.enum(["quick", "standard"]).optional().describe("quick = 20 drafts per opening per slot (default), standard = 40."),
        rankings: z.string().optional().describe('Name of an uploaded ranking to use. Leave empty for the newest upload; "none" for market order.'),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string; team?: string; depth?: "quick" | "standard"; rankings?: string }) => {
      const { league: L, id, d } = await resolveLeague(ctx, a.league_id);
      const [saved, ranking] = await Promise.all([savedKeepers(ctx, L.id), pickRankings(ctx, a.rankings)]);
      const setup = await buildDraftRoomSetup({
        sleeperLeagueId: id,
        seed: `${L.id}|draft-room`,
        leagueName: L.name,
        sleeperUsername: d.sleeperUsername,
        savedKeepers: saved,
        rankings: ranking ? { name: ranking.name, entries: ranking.entries } : null,
        rules: await fetchSavedRules(ctx.supabase, L.id),
      });
      const [users, rosters] = await Promise.all([fetchSleeperUsers(id), fetchSleeperRosters(id)]);
      const names = buildManagerNameLookup(users, rosters);
      const myTeam = !a.team && setup.userTeam ? setup.userTeam : String(findRoster(rosters, users, names, a.team, d).roster_id);
      const n = setup.teams.length;
      const planSetup: PlanSetup = {
        players: setup.players,
        keepers: setup.keepers,
        teams: setup.teams.map((t) => t.id),
        slotOdds: setup.slotOdds,
        realOrder: setup.realOrder,
        pickOwners: setup.pickOwners,
        profiles: setup.profiles,
        slots: setup.slots,
        rounds: setup.rounds,
        replacement: setup.replacement,
        userTeam: myTeam,
        userSlot: null,
      };
      const result = compareDraftSlots(planSetup, { runs: a.depth === "standard" ? 40 : 20, seed: `${myTeam}|slots` });
      const teamName = (tid: string) => setup.teams.find((t) => t.id === tid)?.name ?? tid;
      const pickLabel = (overall: number) => {
        const round = Math.ceil(overall / n);
        return `${round}.${String(overall - (round - 1) * n).padStart(2, "0")}`;
      };
      const realSlot = setup.realOrder ? setup.realOrder.indexOf(myTeam) + 1 : null;
      return {
        draftSeason: setup.draftSeason,
        team: teamName(myTeam),
        bestSlot: result.best,
        slotsRankedBestFirst: result.ranked,
        slotsWithinNoiseOfBest: result.slots.filter((s) => s.tiedWithBest).map((s) => s.slot),
        sleeperDraftOrderSet: realSlot ? `Sleeper already has the draft order: this team picks ${realSlot}. Other teams keep their real spots in this comparison.` : null,
        chooseOrderOdds: planSetup.slotOdds[planSetup.teams.indexOf(myTeam)]?.map((p, i) => `choose ${i + 1}${i === 0 ? "st" : i === 1 ? "nd" : i === 2 ? "rd" : "th"}: ${Math.round(p * 100)}%`) ?? null,
        chooseOrderNote: "Royal Rumble finishers choose their draft slot in finishing order (winner first). chooseOrderOdds is this team's chance of choosing 1st, 2nd... from the season sim + Rumble. If the top slot on the list is taken, the next one is the pick.",
        rankingsUsed: setup.rankings ? `${setup.rankings.name} (${setup.rankings.matched} matched, ${setup.rankings.added} added)` : "market order (no uploaded rankings)",
        keepersAssumed: setup.keepers.map((k) => ({ team: teamName(k.teamId), player: k.player.name, position: k.player.position, round: k.round, source: k.source })),
        managerHistorySeasons: setup.historySeasons,
        draftsPerOpeningPerSlot: result.runs,
        slots: result.slots.map((s) => ({
          slot: s.slot,
          startingLineupPtsPerWeek: { average: r1(s.starters.mean), range10to90: `${r1(s.starters.low)}-${r1(s.starters.high)}` },
          behindBestSlot: s.slot === result.best ? null : `${r1(-s.vsBest.mean)} pts/wk (margin ${r1(-s.vsBest.high)} to ${r1(-s.vsBest.low)})`,
          withinNoiseOfBest: s.tiedWithBest,
          pastSeasonsVsAverageSlot: `${s.past.pts >= 0 ? "+" : ""}${Math.round(s.past.pts)} pts/season, above average in ${s.past.seasonsAhead} of ${s.past.seasons} seasons`,
          avgRosterRank: r1(s.finish),
          top3RosterPct: Math.round(s.top3 * 100),
          bestOpening: s.strategy.label,
          yourKeeper: s.keepers.map((k) => `${k.player.name} uses pick ${pickLabel(k.overall)} (round ${k.round})`),
          typicalLineup: s.lineup.map((l) => `${l.slot}: ${l.player ? `${l.player.name} (${l.player.position}, ${r1(l.weekly)}, ${l.keeper ? "keeper" : `round ${l.round ?? "?"}`})` : `waiver-level (${r1(l.weekly)})`}`),
          picks: s.picks.map((p) => ({
            pick: pickLabel(p.overall),
            take: p.positions.slice(0, 2).map((x) => `${x.position} ${Math.round(x.share * 100)}%`).join(" / "),
            usually: p.players.map((x) => `${x.player.name} (${Math.round(x.share * 100)}%)`),
          })),
        })),
        howMuchToTrustIt:
          "Backtest on 7 real seasons (2018-2025, 12-team, with and without keepers, docs/backtests/draft-slots.md): the simulation's slot ranking did not predict which slot really turned out best (rank correlation about 0; its pick did -5 pts/season vs an average slot, 95% CI -13 to +3). Real gaps between slots (about 48 pts/season best to worst) were mostly player luck. The one steady pattern: picks 9-12 beat the average slot in all 7 seasons, but only by about 4 pts/season (0.3 pts/week); picks 1-4 lagged in 6 of 7. Tell the person the slot matters much less than how they draft, and use the simulation mostly for the lineup and pick-by-pick plan at the slot they get.",
        method:
          "Starting lineup points per week are from projections in the league's scoring; ranges are the 10th-90th percentile of simulated drafts. Every slot uses the same simulated opponents and draft orders, so gaps between slots come from the slot. A gap whose margin reaches 0 is within the simulation's noise. Values = the app's draft board (market order + lineup need, half-strength price fixes). Player luck after the draft is not included and usually matters more than the slot.",
      };
    })
  );

  server.registerTool(
    "find_trades",
    {
      title: "Trade finder",
      description:
        "Trade ideas for a team that both managers should want: 1-for-1, 2-for-1 and 1-for-2 swaps with every other team, and the team's picks for a non-contender's best players (or its players for a contender's picks). Each idea has what each side gives, its worth to each side (starter points this season plus next year's picks and keeper at the league's going rate; this season counts a quarter for teams out of the race) and title odds before and after from a season simulation. Same as the app's Find trades page. Use these as conversation starters; the manager's own taste isn't known.",
      inputSchema: { league_id: leagueId, team: team.describe("Whose trade ideas. Leave empty for the user's own team."), limit: z.number().int().min(1).max(10).default(5) },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string; team?: string; limit: number }) => {
      const { league: L, id, d } = await resolveLeague(ctx, a.league_id);
      const setup = await loadTradeSetup(id, await fetchSavedRules(ctx.supabase, L.id), `${id}|finder`);
      const me = findRoster(setup.model.rosters, setup.model.users, setup.model.names, a.team, d);
      const ideas = setup.ideas(String(me.roster_id), { limit: a.limit });
      const odds = (o: { before: TeamOutlook; after: TeamOutlook } | undefined) => (o ? { titlePct: { before: r1(o.before.champPct), after: r1(o.after.champPct) } } : null);
      return {
        team: setup.teamName(me.roster_id),
        titleOddsNow: r1(setup.outlooks.get(String(me.roster_id))?.champPct ?? 0),
        ideas: ideas.map((i) => ({
          partner: setup.teamName(i.trade.teamB),
          ...setup.describe(i.trade),
          worthToYou: r1(i.worth.a.worth),
          worthToPartner: r1(i.worth.b.worth),
          you: odds(i.odds?.a),
          partnerOdds: odds(i.odds?.b),
          rosterDrops: { you: i.worth.a.dropped.map(setup.playerName), partner: i.worth.b.dropped.map(setup.playerName) },
        })),
        method:
          "About 5,000 candidate deals scored on projected starting lineups for the rest of the season (after roster drops) plus next year's pick and keeper value at the league's going rate; only deals both sides gain from are kept, best for this team first, two per partner at most, then each is run through 1,200 simulated seasons for title odds.",
      };
    })
  );

  server.registerTool(
    "trade_history",
    {
      title: "League trade history",
      description:
        "Every completed trade in the league over the last few seasons, graded as of now (re-graded every week): what each team got, a score (value each side has gotten so far), each side's share and letter grade (A way ahead, C about even, F way behind), how the grade moved (4 weeks in, end of each season, now), and which player each traded pick turned into. Use it for 'who won that trade', a manager's trading habits, or what similar deals have looked like in this league.",
      inputSchema: {
        league_id: leagueId,
        seasons: z.number().int().min(1).max(5).default(3),
        team: z.string().optional().describe("Only trades involving this team. Leave empty for all."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string; seasons: number; team?: string }) => {
      const { id } = await resolveLeague(ctx, a.league_id);
      let rows = await loadTradeHistory(id, a.seasons);
      if (a.team) {
        const [users, rosters] = await Promise.all([fetchSleeperUsers(id), fetchSleeperRosters(id)]);
        const names = buildManagerNameLookup(users, rosters);
        const r = findRoster(rosters, users, names, a.team, {});
        rows = rows.filter((row) => row.sides.some((s) => s.rosterId === r.roster_id));
      }
      return {
        trades: rows.map(({ timeline: _timeline, ...row }) => row),
        note: "value = points the received players scored in the receiving team's starting lineup since the trade (all seasons since, so keepers keep counting) + traded picks. A pick counts at this league's typical value for its round until used, then as the drafted player's starter points for the team that picked (plus the round's typical value for the rest of his first season). Grades compare each side's share with an even split; null = too early. checkpoints = the grade 4 weeks in, at the end of each season and now.",
      };
    })
  );

  server.registerTool(
    "league_storylines",
    {
      title: "League storylines for trash talk (Monte)",
      description:
        "The league's best trash-talk material right now, already ranked, plus the card of the week (one standout story from the week just played, a new one each week, with its picture): fraud watch (high in the standings, low in points), cursed teams (lots of points, bad record), the manager leaving the most points on the bench, win and losing streaks, team names their season is making fun of, trade autopsies (what each side's players have actually scored since), trade-shy managers, the season's lowest score, last week's robbery and blowout, and the toilet bowl. Plus every matchup this week with its all-time head-to-head, plain standings (record, points for and against, streak, bench points, season high and low), last week's scores, roast lines per team, and share-card picture links with captions. Plain facts only: no odds, projections or grades. Use it with the monte prompt for group-chat posts, video scripts and recaps.",
      inputSchema: {
        league_id: leagueId,
        week: z.number().int().optional().describe("The week to talk about. Defaults to the last week played."),
        team: z.string().optional().describe("Focus team for roasts (name, Sleeper username or roster id). Leave empty for every team."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string; week?: number; team?: string }) => {
      const { id } = await resolveLeague(ctx, a.league_id);
      const b = await loadBanter(id, { week: a.week });
      let roasts = b.roasts;
      if (a.team) {
        const [users, rosters] = await Promise.all([fetchSleeperUsers(id), fetchSleeperRosters(id)]);
        const r = findRoster(rosters, users, buildManagerNameLookup(users, rosters), a.team, {});
        roasts = roasts.filter((x) => x.rosterId === r.roster_id);
      }
      const keep = new Set(roasts.map((r) => `roast-${r.rosterId}`));
      return {
        league: b.league,
        season: b.season,
        weekJustPlayed: b.week,
        upcomingWeek: b.currentWeek,
        cardOfTheWeek: b.cardOfTheWeek && {
          label: b.cardOfTheWeek.label,
          headline: b.cardOfTheWeek.headline,
          facts: b.cardOfTheWeek.facts,
          teams: b.cardOfTheWeek.teams,
          imageUrl: (() => {
            const c = b.cards.find((x) => x.id === "card-of-the-week");
            return c ? `${ctx.origin}${c.imagePath}` : null;
          })(),
        },
        storylines: b.storylines.map(({ label, headline, facts, teams }) => ({ label, headline, facts, teams })),
        matchupsThisWeek: b.rivalries.map((r) => ({ teams: [`${r.a.team} (${r.a.record})`, `${r.b.team} (${r.b.record})`], history: r.lines })),
        lastWeekScores: b.results.map((r) => `${r.winner} ${r.winnerPoints.toFixed(1)}, ${r.loser} ${r.loserPoints.toFixed(1)}`),
        standings: b.standings,
        roasts: roasts.map((r) => ({ team: r.team, lines: r.lines })),
        shareCards: b.cards.filter((c) => !c.id.startsWith("roast-") || keep.has(c.id)).map((c) => ({ title: c.title, imageUrl: `${ctx.origin}${c.imagePath}`, caption: c.caption })),
        guidance:
          "Everything here is a plain fact from Sleeper: records, points, scores, streaks, bench points (points the team's benched players scored beyond its starters, with the best possible lineup) and trades (points each traded player has scored in his new team's lineup since). Don't add odds, projections, grades or percentages, and don't invent stats. Keep it about fantasy football, never personal. shareCards are 1080x1350 pictures anyone can open, with captions ready to paste.",
      };
    })
  );

  server.registerPrompt(
    "monte",
    {
      title: "Monte: league trash talk",
      description: "Monte, the league's stat-nerd roast master, writes trash talk from real results: a group-chat drop, a 60-second video script, matchup hype, a comeback for a roasted friend, or a season roast.",
      argsSchema: {
        format: z.string().optional().describe("drop (group-chat post, default), card (caption for the card of the week), video (60-second script), hype (one matchup), comeback (defend a team that got roasted) or season (end-of-season roast)"),
        target: z.string().optional().describe("A team to focus on, if any"),
        week: z.string().optional().describe("Week number; defaults to the last week played"),
      },
    },
    (args: { format?: string; target?: string; week?: string }) => {
      const f = (args.format ?? "drop").toLowerCase();
      const job = f.startsWith("video")
        ? "Write a 60-second video script: a cold-open hook, 4 to 6 quick beats (each with on-screen text and a voiceover line, and which share card to show), and a closer that sets up next week."
        : f.startsWith("hype")
          ? `Write a hype post for ${args.target ? `${args.target}'s matchup` : "the game of the week"}: the all-time history, the records, who's hot and who's not, and a prediction you'd bet your keeper on (said as a joke, no numbers).`
          : f.startsWith("come")
            ? `Write a comeback for ${args.target ?? "my team"}: take every roast in the data about them and flip it, Monte-style, with the facts that make them look good.`
            : f.startsWith("season")
              ? "Write an end-of-season roast: one award per team, each backed by a real stat from the season."
              : f.startsWith("card")
                ? "Write the caption for this week's card of the week (cardOfTheWeek in the data): two or three punchy lines to post with its picture, then the picture link."
                : "Write a group-chat drop: lead with the card of the week, then 3 or 4 more short punches, one storyline each, with an emoji to lead each one. Under 120 words.";
      return {
        messages: [
          {
            role: "user" as const,
            content: {
              type: "text" as const,
              text: `You're Monte: a stat nerd with a roast comic's timing. You've watched every game this league has played and you remember all of it. Call league_storylines${args.week ? ` for week ${args.week}` : ""}${args.target ? ` with team "${args.target}"` : ""} for my league, pick the best 3 to 5 storylines (fraud watch, name checks, trade autopsies and bench disasters usually hit hardest), and turn each into a joke the facts set up. Rules: only plain facts it gives you (records, points, scores, streaks, bench points, trades, head-to-head). Never use odds, projections, grades or percentages. Round points to whole numbers unless a decimal is funnier. Short sentences, confident, petty, never mean about anything but fantasy football. ${job}${args.target ? ` Make ${args.target} the star (or the victim).` : ""}`,
            },
          },
        ],
      };
    }
  );

  server.registerTool(
    "live_draft",
    {
      title: "Live draft coach",
      description:
        "Reads the league's Sleeper draft as it happens: who's on the clock, the user's next pick and how many picks away, their roster and open starting spots, recent picks, best available with how much each adds to the user's lineup, and keepers expected but not entered yet. When it's the user's turn: the best pick, with each option drafted and the rest of the draft played out by every manager's real habits. Otherwise: who's likely still there at the user's next pick and who's probably gone. After the draft: every team's playoff and title odds from the rosters as drafted. Call it again after each pick; data is live. Make picks in the Sleeper app.",
      inputSchema: {
        league_id: leagueId,
        draft: z.string().optional().describe("A Sleeper draft link or id (a mock draft works). Leave empty for the league's live, upcoming or latest draft."),
        team: z.string().optional().describe("The user's team in this draft, if it can't be worked out from their Sleeper username."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string; draft?: string; team?: string }) => {
      const { league: L } = await resolveLeague(ctx, a.league_id);
      return liveDraftAdvice(ctx.supabase, L, { draft: a.draft, team: a.team });
    })
  );

  server.registerTool(
    "compare_players",
    {
      title: "Compare players side by side",
      description:
        "Puts 2 to 6 players side by side (the user's own, free agents, or anyone on another team in the league), with who has each one. For each: fantasy points in the league's scoring (per game and totals, best game, top-12 weeks), usage (snap share, targets and target share, air yards share, carries and carry share, catches, red-zone looks, QB pass attempts), yards and TDs, this week's blended projection with floor and ceiling, rest-of-season projected points through the league's last playoff week, and each remaining game with how that defense treats the position this season. 'leaders' says who leads each stat. Use it for 'this guy or that guy' questions: a waiver add vs a player on the roster, trade targets, start/sit between two. Same numbers as the app's Compare page.",
      inputSchema: {
        league_id: leagueId,
        players: z.array(z.string()).min(2).max(MAX_COMPARE).describe('Player names (any team or free agents), e.g. ["Bijan Robinson", "Jahmyr Gibbs"].'),
        window: z.enum(["season", "last5", "last3"]).optional().describe("Which games the stats cover: the whole season (default), the last 5 or the last 3 games each player played."),
        team: z.string().optional().describe("The user's team, if it can't be worked out from their Sleeper username (marks which players are theirs)."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string; players: string[]; window?: CompareWindow; team?: string }) => {
      const { id, d } = await resolveLeague(ctx, a.league_id);
      const { state, league, rosters, users, names } = await loadLeagueBasics(id);
      const week = currentWeek(state);
      let myRosterId: number | null = null;
      try {
        myRosterId = findRoster(rosters, users, names, a.team, d).roster_id;
      } catch {
        if (a.team) throw new UserError(`No team matches "${a.team}".`);
      }
      const lctx = {
        season: Number(state.season),
        week,
        lastWeek: rosLastWeek(league.settings, week),
        scoring: league.scoring_settings ?? {},
        rosters,
        names,
        myRosterId,
      };
      const pool = await loadCandidates(lctx);
      const ids = a.players.map((w) => {
        const q = normalizePlayerName(w);
        const exact = pool.filter((c) => normalizePlayerName(c.name) === q);
        const hits = exact.length ? exact : pool.filter((c) => normalizePlayerName(c.name).includes(q));
        if (!hits.length) throw new UserError(`No player called "${w}" found.`);
        // several matches (a common name): rostered first, then the higher projection (the list is already sorted that way)
        return [...hits].sort((x, y) => Number(y.rosterId !== null) - Number(x.rosterId !== null) || y.proj - x.proj)[0].id;
      });
      const players = await loadComparison([...new Set(ids)], lctx);
      const win = a.window ?? "season";
      const metrics = metricsFor(players, [...GROUPS]);
      const table = metrics.map((m) => {
        const pg = players.map((p) => metricValue(m, p, m.group === "outlook" ? "season" : win, true));
        const tot = m.counting ? players.map((p) => metricValue(m, p, win, false)) : null;
        const top = leaders(pg, m.lowerIsBetter);
        return {
          stat: m.label,
          group: GROUP_LABEL[m.group],
          ...(m.hint ? { meaning: m.hint } : {}),
          values: Object.fromEntries(players.map((p, i) => [p.name, tot ? `${formatMetric(m, pg[i], true)} a game (${formatMetric(m, tot[i], false)} total)` : formatMetric(m, pg[i], true)])),
          leader: top.length ? top.map((i) => players[i].name).join(" and ") : null,
        };
      });
      return {
        week,
        games: WINDOW_LABEL[win],
        players: players.map((p) => ({
          player: p.name,
          position: p.position,
          nflTeam: p.team,
          age: p.age,
          onTeam: p.owner.mine ? "the user's team" : p.owner.label,
          injury: injuryForTool(p.injury),
          gamesPlayed: p.windows[win].games,
          lastWeeks: p.games.slice(-6).map((g) => ({ week: g.week, opponent: g.opp, points: g.played ? g.points : null, snapPct: g.snapPct === null ? null : Math.round(g.snapPct * 100) })),
          thisWeek: p.thisWeek,
          restOfSeason: p.ros.map((w) => ({ week: w.week, opponent: w.opponent ?? "bye", projection: w.opponent ? w.projection : 0, matchup: matchupLabel(w.matchup) })),
        })),
        stats: table,
        method:
          "Points in the league's scoring from Sleeper's weekly box scores. Shares are the player's targets / carries / air yards over his team's in the games he played. Projection, floor and ceiling are the app's blended weekly projection (8 in 10 games land between floor and ceiling). Matchup: points that defense has allowed to the position this season vs the average defense (easy/tough = 10%+ either way). Leading more rows is not a verdict on its own: weigh the stats that matter for the user's lineup and say why.",
      };
    })
  );

  server.registerTool(
    "manager_tendencies",
    {
      title: "Manager tendencies",
      description:
        "How each manager in the league has drafted and traded in the league's past seasons (up to 5): position mix by round (rounds 1-3, 4-8, 9+) against the league's mix, the round they usually take their first QB/TE/K/DEF, how often they draft rookies, every keeper they've kept, and their trades this season and last (draft picks bought vs sold). 'standouts' lists the habits that differ most from the league. These are the same habits the app's mock draft, draft plan and Draft day use to predict opponents' picks. Leave team empty for every manager.",
      inputSchema: {
        league_id: leagueId,
        team: z.string().optional().describe("Only this team (name, Sleeper username or roster id). Leave empty for every manager."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string; team?: string }) => {
      const { id } = await resolveLeague(ctx, a.league_id);
      const { tendencies, seasons } = await loadManagerTendencies(id);
      let list = tendencies;
      if (a.team) {
        const [users, rosters] = await Promise.all([fetchSleeperUsers(id), fetchSleeperRosters(id)]);
        const names = buildManagerNameLookup(users, rosters);
        const r = findRoster(rosters, users, names, a.team, {});
        list = tendencies.filter((t) => t.owner === r.owner_id);
      }
      return {
        historySeasons: seasons,
        note: "Shares are of each manager's non-keeper picks; 'league' is every manager combined. Small samples (one or two drafts) are noisy.",
        managers: list.map(({ owner: _owner, ...t }) => t),
      };
    })
  );

  server.registerTool(
    "draft_review",
    {
      title: "Last draft's steals and busts",
      description:
        "Draft prep: the league's most recent draft, every drafted QB/RB/WR/TE's Sleeper ADP rank next to where he really finished (hindsight re-draft order: points above a replacement-level player at his position, the league's scoring). Steals beat ADP by 12+ spots, busts missed it by 12+ (with missed games, keeper and rookie notes), counts by round, and the best undrafted players. 'lessons' are what 7 seasons (2020-2026) and a replay of 10,684 real Sleeper teams say about those patterns, and whether the app's rankings use them: injuries cause most busts, players coming off a short season are already priced down, steals come from rounds 4-12, and the 2026 surprises (old vets, late QBs, early rookies busting) did not repeat across seasons. Don't present a one-season pattern as a rule. Leave team empty for the whole league.",
      inputSchema: {
        league_id: leagueId,
        team: z.string().optional().describe("Only picks by this team (part of the team name). Leave empty for every team."),
        spots: z.number().int().min(1).max(60).optional().describe("Spots better/worse than ADP that count as a steal/bust (default 12)."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string; team?: string; spots?: number }) => {
      const { id } = await resolveLeague(ctx, a.league_id);
      const review = await loadDraftReview(id, a.spots ?? 12);
      if (!review) return { note: "No finished draft with games played yet in this league's Sleeper history." };
      const mine = (r: { team: string }) => !a.team || r.team.toLowerCase().includes(a.team.toLowerCase());
      const row = (r: (typeof review.steals)[number]) => ({
        player: r.name, position: r.position, drafted_by: r.team, pick: r.pickNo, round: r.round,
        adp_rank: r.adpRank, finish_rank: r.finishRank >= 250 ? "250+" : r.finishRank, position_finish: `${r.position}${r.positionFinish}`,
        spots: r.spots, points: r.points, games: r.games, notes: r.notes,
      });
      return {
        season: review.season,
        in_progress: review.inProgress,
        weeks_counted: review.weeksCounted,
        threshold_spots: review.threshold,
        counts: { steals: review.steals.length, busts: review.busts.length, close_to_adp: review.inLine, busts_missed_4plus_games: Math.round(review.bustsHurtShare * 100) / 100 },
        by_round: review.byRound,
        steals: review.steals.filter(mine).map(row),
        busts: review.busts.filter(mine).map(row),
        best_undrafted: review.undrafted.map((u) => ({ player: review.undraftedNames[u.playerId], position: u.position, finish_rank: u.finishRank, points: u.points })),
        lessons: DRAFT_LESSONS,
        method: "ADP = Sleeper's season ADP for the league's scoring. Finish = rank by points above replacement (the best player left after every team's starters, average of the next 3). Kickers and defenses are left out. 12 spots is a low bar: about 9 in 10 players outside round 3 miss or beat ADP by that much.",
      };
    })
  );

  server.registerTool(
    "breakout_shortlist",
    {
      title: "Breakout shortlist (draft prep)",
      description:
        "Draft prep: next season's mid-round RB/WR (13th-48th at the position by Sleeper ADP) and TE (13th-24th), the price range where about 12 players a year finish top 12 at their position (the next Bucky Irving / Matthew Golden / Chuba Hubbard). Each player has a profile tier with its 2020-2026 top-12 rate: young depth-chart starter who was an NFL 1st-round pick (28%), young starter in his first 3 seasons (21%), healthy veteran starter (23%), young backup (8%), or red flags (new team, short season: 9%); same-price players averaged 17-18%. Help the person pick 4-6 targets and say why, but be honest: about 1 in 5 hit, price matters most, and the profile is a tie-breaker (as a price bump it cost points in the draft replay), so don't advise reaching more than a few picks. Depth charts are Sleeper's and change all summer. The person stars targets on the app's Breakout shortlist page; Draft day marks them.",
      inputSchema: {
        league_id: leagueId,
        position: z.enum(["RB", "WR", "TE"]).optional().describe("Only this position."),
        all: z.boolean().optional().describe("true = everyone in the price range; default = young starters and healthy starters only."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string; position?: "RB" | "WR" | "TE"; all?: boolean }) => {
      const { id } = await resolveLeague(ctx, a.league_id);
      const list = await loadBreakoutShortlist(id);
      const rows = list.rows.filter((r) => (!a.position || r.position === a.position) && (a.all || r.tier !== "other"));
      return {
        season: list.season,
        note: rows.length ? undefined : "No ADP for that season yet (Sleeper posts it in the spring/summer).",
        players: rows.map((r) => ({
          player: r.name, position: r.position, team: r.team, position_adp: `${r.position}${r.positionAdp}`, adp: Math.round(r.adp),
          profile: r.tier, past_top12_rate: r.hitRate, good: r.good, watch_out: r.flags,
        })),
        track_record: BREAKOUT_TRACK_RECORD,
        last_3_seasons: BREAKOUT_EXAMPLES,
      };
    })
  );

  server.registerTool(
    "track_record",
    {
      title: "How accurate the app has been",
      description:
        "The app's graded track record for a league this season: matchup win chances (when we said 70%, how often it happened), player projection misses by position, start/sit (did our lineup outscore the one the manager set), waiver and FAAB calls, and playoff/title odds. Use it to say how much to trust the other tools' numbers.",
      inputSchema: { league_id: leagueId },
      annotations: { readOnlyHint: true, openWorldHint: false },
    },
    run(async (a: { league_id?: string }) => {
      const { league: L, id } = await resolveLeague(ctx, a.league_id);
      const state = await fetchNflState();
      const season = Number(L.season || state.season);
      const t = summarizeLedger(await loadLedger(ctx.supabase, id, season));
      const pct = (n: number | null) => (n === null ? null : Math.round(n * 100));
      return {
        season,
        currentWeek: currentWeek(state),
        matchups: {
          graded: t.matchups.calls,
          favoriteWonPct: pct(t.matchups.favoriteRight),
          brierScore: t.matchups.brier === null ? null : Math.round(t.matchups.brier * 1000) / 1000,
          calibration: t.matchups.calibration.map((r) => ({ weSaid: `${Math.round(r.from * 100)}-${Math.round(r.to * 100)}%`, calls: r.n, happenedPct: pct(r.actual) })),
        },
        projections: t.projections.map((r) => ({ position: r.position, games: r.n, avgMiss: r1(r.mae), scoredVsProjection: r1(r.bias) })),
        startSit: { ...t.startSit, avgGain: t.startSit.avgGain === null ? null : r1(t.startSit.avgGain), followedWinRate: pct(t.startSit.followedWinRate) },
        waivers: { graded: t.waivers.calls, projectedAvg: t.waivers.projectedAvg === null ? null : r1(t.waivers.projectedAvg), actualAvg: t.waivers.actualAvg === null ? null : r1(t.waivers.actualAvg) },
        faab: { claimed: t.faab.claimed, bid50WonPct: pct(t.faab.won50), bid75WonPct: pct(t.faab.won75), bid90WonPct: pct(t.faab.won90) },
        playoffOdds: { graded: t.playoffOdds.calls, brierScore: t.playoffOdds.brier },
        waitingOnGames: t.pending,
        method:
          "Every prediction is saved when it's made (a daily snapshot of every team before kickoff, plus each answer the app or this connector gives), then graded after the games with Sleeper's actual points. Brier score: 0 perfect, 0.25 coin flip.",
      };
    })
  );
}

export const SERVER_INSTRUCTIONS = INSTRUCTIONS;
