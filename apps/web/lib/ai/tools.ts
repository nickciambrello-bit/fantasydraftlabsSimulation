// The app's features as MCP tools, so Claude (or any AI that speaks MCP) can
// act as a chat layer over a Sleeper league. Every tool is read-only: it
// loads the league fresh from Sleeper, runs the same engine as the web pages
// and returns plain JSON for the AI to explain.

import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import {
  adpRoundForValue,
  applyTrade,
  bestProjectedLineup,
  DEFAULT_PICK_RATE,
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
  summarizeDraftPlan,
  type FaabClaim,
  type LeagueTeam,
  type PlanSetup,
  type TeamOutlook,
  type WeeklyPlayer,
  type WeekRoster,
} from "@fantasy-labs/engine";
import { buildDraftRoomSetup } from "@/lib/draftSetup";
import { loadClaims } from "@/lib/faabClaims";
import { normalizePlayerName } from "@/lib/players";
import { buildKeeperRankings, loadSeasonModel, makeNextSeasonValue } from "@/lib/seasonModel";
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
  fetchNflState,
  fetchTradedPicks,
  fetchWeekProjections,
  positionRanks,
  projectedPoints,
  WILL_NOT_PLAY,
  type WeekProjection,
} from "@/lib/sleeperSeason";

/** Defaults baked into the connector link (?league=...&user=...), so the AI doesn't have to ask every time. */
export type ConnectorDefaults = { leagueId?: string; sleeperUsername?: string };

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

function leagueIdOf(given: string | undefined, d: ConnectorDefaults): string {
  const id = (given ?? d.leagueId ?? "").trim();
  if (!id) {
    throw new UserError(
      "No league picked. Pass league_id (a Sleeper league id), or call find_my_leagues with the user's Sleeper username to list their leagues."
    );
  }
  if (!/^\d{6,25}$/.test(id)) throw new UserError(`"${id}" doesn't look like a Sleeper league id (it should be a long number).`);
  return id;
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
  if (!proj) return { id, name: id, position: "?", projection: 0, team: null, opponent: null, status: null, note: "No game this week" };
  const out = proj.injuryStatus !== null && WILL_NOT_PLAY.has(proj.injuryStatus);
  return {
    id,
    name: proj.name || id,
    position: proj.position,
    projection: out ? 0 : projectedPoints(proj.stats, scoring, proj.position),
    team: proj.team,
    opponent: proj.opponent,
    status: proj.injuryStatus,
    note: out ? `${proj.injuryStatus}: not expected to play` : undefined,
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
  .describe("Sleeper league id. Leave empty to use the league in the connector link.");
const team = z
  .string()
  .optional()
  .describe("Team name, Sleeper username or roster id. Leave empty for the user's own team (from the connector link).");

const INSTRUCTIONS = `Fantasy Draft Labs: a chat layer over the user's Sleeper fantasy football league, using the same simulation engine as the Fantasy Draft Labs web app.
All tools are read-only. Nothing here can change anything in Sleeper (no lineup changes, claims, trades or messages); tell the user to make moves in the Sleeper app.
Start with league_overview if you don't know the league yet. If no league is set, ask for the user's Sleeper username and call find_my_leagues.
Teams can be named by team name, Sleeper username or roster id. Leaving 'team' empty means the user's own team when the connector link includes their username.
Data is pulled live from Sleeper on every call (projections are Sleeper's, rescored with the league's scoring). Each response has respondedAt; mention it if timing matters (injury news, Sunday morning).
Simulation results (win %, playoff odds, values) come from Monte Carlo runs, so they move by a point or so between calls. Explain the 'why' in plain language and keep numbers rounded.
League rules the engine already models for keeper leagues like JandO: 1 keeper per team kept at the round he was drafted (undrafted: next-season ADP round + 2), snake draft, draft order from a loser bracket plus a Royal Rumble lottery.`;

// ------------------------------------------------------------------ tools

export function registerAppTools(server: McpServer, d: ConnectorDefaults) {
  server.registerTool(
    "find_my_leagues",
    {
      title: "Find my Sleeper leagues",
      description: "Lists a Sleeper user's NFL leagues for a season, with each league's id. Use when no league is set or the user asks about a different league.",
      inputSchema: {
        sleeper_username: z.string().optional().describe("Sleeper username. Leave empty to use the one in the connector link."),
        season: z.number().int().optional().describe("Season year. Defaults to the current NFL season."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { sleeper_username?: string; season?: number }) => {
      const name = (a.sleeper_username ?? d.sleeperUsername ?? "").trim();
      if (!name) throw new UserError("Pass the user's Sleeper username.");
      const userRes = await fetch(`https://api.sleeper.app/v1/user/${encodeURIComponent(name)}`, { cache: "no-store" });
      const user = userRes.ok ? await userRes.json() : null;
      if (!user?.user_id) throw new UserError(`Sleeper has no user named "${name}".`);
      const season = a.season ?? Number((await fetchNflState()).season);
      const res = await fetch(`https://api.sleeper.app/v1/user/${user.user_id}/leagues/nfl/${season}`, { cache: "no-store" });
      const leagues: { league_id: string; name: string; season: string; status: string; total_rosters: number }[] = res.ok ? await res.json() : [];
      return {
        sleeperUser: user.display_name,
        season,
        leagues: leagues.map((l) => ({ leagueId: l.league_id, name: l.name, status: l.status, teams: l.total_rosters })),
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
      const id = leagueIdOf(a.league_id, d);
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
        nfl: { season: state.season, week: state.display_week || state.week, seasonType: state.season_type },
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
      const id = leagueIdOf(a.league_id, d);
      const { state, league, rosters, users, names } = await loadLeagueBasics(id);
      const roster = findRoster(rosters, users, names, a.team, d);
      const week = Math.max(1, state.display_week || state.week || 1);
      const [now, next] = await Promise.all([
        fetchWeekProjections(state.season, week),
        fetchWeekProjections(state.season, week + 1).catch(() => new Map<string, WeekProjection>()),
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
          slot: reserve.has(pid) ? "IR" : taxi.has(pid) ? "Taxi" : undefined,
          [`week${week}Projection`]: r1(p.projection),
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
    "start_sit",
    {
      title: "Start/sit advice",
      description:
        "Simulates the team's matchup 6,000 times and returns the lineup most likely to WIN (not just the highest projection), the win chance, recommended changes, close calls and the bench. Same engine as the app's Start/Sit page.",
      inputSchema: { league_id: leagueId, team, week: z.number().int().optional().describe("NFL week. Defaults to the current week.") },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string; team?: string; week?: number }) => {
      const id = leagueIdOf(a.league_id, d);
      const { state, league, rosters, users, names } = await loadLeagueBasics(id);
      const me = findRoster(rosters, users, names, a.team, d);
      const week = a.week ?? (state.display_week || state.week);
      const [matchups, projections] = await Promise.all([fetchMatchups(id, week), fetchWeekProjections(state.season, week)]);
      const scoring = league.scoring_settings ?? {};
      const slots = league.roster_positions ?? [];
      const mine = matchups.find((m) => m.roster_id === me.roster_id);
      const roster = (mine?.players ?? me.players ?? []).map((pid) => weekPlayer(pid, projections.get(pid), scoring));
      const opp = mine?.matchup_id ? matchups.find((m) => m.matchup_id === mine.matchup_id && m.roster_id !== me.roster_id) : undefined;
      if (!opp) return { week, team: names[me.roster_id]?.name, message: `No matchup for this team in week ${week} (bye, or the schedule isn't set).` };
      const oppPlayers = (opp.players ?? []).map((pid) => weekPlayer(pid, projections.get(pid), scoring));
      const oppSet = (opp.starters ?? []).filter((x) => x && x !== "0");
      const oppStarters: WeeklyPlayer[] = oppSet.length
        ? oppPlayers.filter((p) => oppSet.includes(p.id))
        : bestProjectedLineup(oppPlayers, slots).flatMap((s) => (s.player ? [s.player] : []));
      const advice = startSitAdvice(roster, slots, oppStarters, { sims: 6000, seed: `${id}|${week}` });
      const byId = new Map(roster.map((p) => [p.id, p]));
      const nameOf = (pid: string) => byId.get(pid)?.name ?? pid;
      const starterIds = new Set(advice.lineup.flatMap((s) => (s.player ? [s.player.id] : [])));
      const current = new Set((mine?.starters ?? []).filter((x) => x && x !== "0"));
      return {
        week,
        team: names[me.roster_id]?.name,
        opponent: names[opp.roster_id]?.name,
        winPct: r1(advice.winPct),
        projectedScore: r1(advice.myMean),
        opponentProjectedScore: r1(advice.oppMean),
        likelyRange10to90: advice.myRange.map(r1),
        winPctStartingByProjectionAlone: r1(advice.projectedLineupWinPct),
        sleeperLineupMatchesAdvice: current.size === 0 ? null : ![...starterIds].some((x) => !current.has(x)),
        recommendedLineup: advice.lineup.map((s) => {
          const p = s.player ? byId.get(s.player.id) : null;
          return { slot: s.slot, player: p?.name ?? null, nflTeam: p?.team ?? null, opponent: p?.opponent ?? null, status: p?.status ?? null, projection: p ? r1(p.projection) : 0 };
        }),
        changesFromProjectionLineup: advice.changes.map((c) => ({
          start: nameOf(c.in.id),
          over: nameOf(c.out.id),
          slot: c.slot,
          winPctGain: r1(c.winDelta),
          projectionDifference: r1(c.projectionDelta),
        })),
        closeCalls: advice.alternatives
          .filter((x) => x.winDelta > -3)
          .slice(0, 6)
          .map((c) => ({ start: nameOf(c.in.id), insteadOf: nameOf(c.out.id), winPctChange: r1(c.winDelta), projectionChange: r1(c.projectionDelta) })),
        bench: roster
          .filter((p) => !starterIds.has(p.id))
          .sort((x, y) => y.projection - x.projection)
          .map((p) => ({ player: p.name, position: p.position, projection: r1(p.projection), note: p.note ?? p.status ?? undefined })),
        method:
          "Sleeper projections rescored with the league's settings; each player's week simulated 6,000 times from how real 2018-2025 games compared with expectations at his position. Opponent uses the lineup set in Sleeper, or their best projected lineup. Out/IR/suspended = 0.",
      };
    })
  );

  server.registerTool(
    "waiver_pickups",
    {
      title: "Waiver pickups and FAAB bids",
      description:
        "Ranks free agents by projected starting-lineup points they add to the team over the next weeks (after the cheapest drop), with FAAB bid suggestions based on what winning claims in this league paid for similar players. Same engine as the app's Waivers page.",
      inputSchema: {
        league_id: leagueId,
        team,
        position: z.enum(["QB", "RB", "WR", "TE", "K", "DEF", "FLEX"]).optional().describe("Only this position. Leave empty for the best pickups at any position."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string; team?: string; position?: string }) => {
      const id = leagueIdOf(a.league_id, d);
      const { state, league, rosters, users, names } = await loadLeagueBasics(id);
      const myRoster = findRoster(rosters, users, names, a.team, d);
      const settings = league.settings ?? {};
      const slots = league.roster_positions ?? [];
      const scoring = league.scoring_settings ?? {};
      const week = state.display_week || state.week;
      const playoffStart = settings.playoff_week_start || 15;
      const playoffRounds = Math.ceil(Math.log2(Math.max(2, settings.playoff_teams || 6)));
      const lastWeek = Math.min(playoffStart + playoffRounds - 1, week + 5);
      const weekNumbers = Array.from({ length: Math.max(1, lastWeek - week + 1) }, (_, i) => week + i);
      const isFaab = settings.waiver_type === 2;
      const budget = settings.waiver_budget || 100;
      const [weekly, claims] = await Promise.all([
        Promise.all(weekNumbers.map((w) => fetchWeekProjections(state.season, w))),
        isFaab ? loadClaims(id, week, budget, scoring).catch(() => [] as FaabClaim[]) : Promise.resolve([] as FaabClaim[]),
      ]);
      const info = new Map<string, WeekProjection>();
      for (const map of weekly) for (const [pid, p] of map) if (!info.has(pid)) info.set(pid, p);
      const weeks: WeekRoster[] = weekly.map((map, i) => ({
        week: weekNumbers[i],
        projections: new Map(
          [...map.values()].map((p) => [p.playerId, p.injuryStatus && WILL_NOT_PLAY.has(p.injuryStatus) ? 0 : projectedPoints(p.stats, scoring, p.position)])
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
      return {
        team: names[myRoster.roster_id]?.name,
        weeksCovered: `${weekNumbers[0]}-${weekNumbers[weekNumbers.length - 1]}`,
        faab: isFaab
          ? { left: budget - (myRoster.settings.waiver_budget_used ?? 0), budget, mostAnyOtherTeamHasLeft: richest, pastWinningClaimsUsed: claims.filter((c) => c.won).length }
          : null,
        pickups: pickups.map((p) => {
          const pi = info.get(p.player.id);
          const advice = isFaab
            ? faabBidAdvice(
                claims,
                { season: Number(state.season), week, position: pi?.position ?? "?", posRank: ranksNow.get(p.player.id) ?? ranksNext.get(p.player.id) ?? null },
                { budget, richestOpponentLeft: richest }
              )
            : null;
          return {
            player: label(p.player.id),
            position: pi?.position,
            nflTeam: pi?.team ?? null,
            injuryStatus: pi?.injuryStatus ?? null,
            projectedPointsOverWindow: r1(total(p.player.id)),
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
          "Points added to the best starting lineup each week (Sleeper projections in league scoring), minus the drop that costs least. Bids: what winning claims in this league paid for comparable players (same position, similar projected rank, recent weeks weigh more). 'Sure win' = $1 more than any other team has left.",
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
      const id = leagueIdOf(a.league_id, d);
      const model = await loadSeasonModel(id, `${id}|outlook`);
      if (!model.inSeason) return { message: "The fantasy season is over or hasn't started, so there's nothing left to simulate.", week: model.week };
      const outlooks = simulateRestOfSeason(model.teams, model.simOptions);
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
        const id = leagueIdOf(a.league_id, d);
        const [model, tradedPicks] = await Promise.all([loadSeasonModel(id, `${id}|trade`), fetchTradedPicks(id)]);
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
        const evaluation = evaluateTrade(teams, trade, { ...simOptions, seed: `${id}|${model.week}` });
        const before = new Map(evaluation.league.map((s) => [s.id, s.before]));
        const after = new Map(evaluation.league.map((s) => [s.id, s.after]));
        const pickValueOf = (k: string, odds: Map<string, TeamOutlook>) => {
          const [round, from] = k.split("-").map(Number);
          const o = odds.get(String(from));
          return o ? expectedPickValue(o.slotOdds, round, keepers) : 0;
        };
        const pickTotal = (ks: string[], odds: Map<string, TeamOutlook>) => ks.reduce((s, k) => s + pickValueOf(k, odds), 0);
        const nextSeasonValue = makeNextSeasonValue([...model.regularWeeks, ...model.playoffWeeks], (pid) => info.get(pid)?.position ?? "?", model.slots, rosters.length);
        const bestKeeper = (t: LeagueTeam | undefined, odds: Map<string, TeamOutlook>) => {
          let best = { value: 0, id: null as string | null, round: 0 };
          const o = t && odds.get(t.id);
          if (!t || !o) return best;
          for (const p of t.players) {
            if (keptThisYear.has(p.id)) continue;
            const round = draftedRound.get(p.id) ?? Math.min(draftRounds, adpRoundForValue(nextSeasonValue(p.id), draftRounds) + 2);
            const value = keeperSurplus(nextSeasonValue(p.id), expectedPickValue(o.slotOdds, round, keepers));
            if (value > best.value) best = { value, id: p.id, round };
          }
          return best;
        };
        const traded = applyTrade(teams, trade);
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
        return {
          trade: {
            [teamName(me.roster_id)]: { sends: [...give.map(nameOf), ...pgive.map(pickLabel)] },
            [teamName(them.roster_id)]: { sends: [...get.map(nameOf), ...pget.map(pickLabel)] },
          },
          tradeDeadlinePassed: deadline ? model.week > deadline : false,
          you: side(me.roster_id, picksOf(me.roster_id), pgive, pget),
          partner: side(them.roster_id, picksOf(them.roster_id), pget, pgive),
          method: `3,000 simulated rests-of-season with and without the trade (same random draws). Pick value = what a player taken in that round scored above a replacement starter the next year (2018-2025, half PPR), adjusted for ${keepers} keeper(s) per team and averaged over the original team's draft-slot odds (loser bracket + Royal Rumble). 'overallNetInStarterPoints' adds this season's starter points to next year's pick + keeper value converted at ${DEFAULT_PICK_RATE} pick points per starter point (this league's deadline-deal going rate). Doesn't account for who a team must drop if it gets more players than it sends.`,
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
      const id = leagueIdOf(a.league_id, d);
      const [model, tradedPicks] = await Promise.all([loadSeasonModel(id, `${id}|picks`), fetchTradedPicks(id)]);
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
        "Ranks keeper options by surplus: projected next-season value above a replacement starter minus the value of the pick he'd cost (round drafted this year; undrafted = ADP round + 2), using each team's draft-slot odds and traded picks. Same engine as the app's Keeper Rankings page.",
      inputSchema: {
        league_id: leagueId,
        team: z.string().optional().describe("Only this team's options. Leave empty for the whole league's best keepers."),
        limit: z.number().int().min(1).max(50).optional().describe("How many to return (default 5 per team, or 15 league-wide)."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string; team?: string; limit?: number }) => {
      const id = leagueIdOf(a.league_id, d);
      const [model, tradedPicks] = await Promise.all([loadSeasonModel(id, `${id}|keepers`), fetchTradedPicks(id)]);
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
        surplus: r1(i.surplus),
        band: i.band,
        reason: i.reason,
      });
      if (a.team) {
        const r = findRoster(rosters, users, names, a.team, d);
        return { draftSeason, keepersPerTeam: model.keepers, team: names[r.roster_id]?.name, options: (rankings.get(r.roster_id) ?? []).slice(0, a.limit ?? 5).map(shape) };
      }
      const all = [...rankings.values()].flat().sort((x, y) => y.surplus - x.surplus);
      return {
        draftSeason,
        keepersPerTeam: model.keepers,
        bestKeeperPerTeam: [...rankings].map(([rid, items]) => ({ team: names[rid]?.name, best: items[0] && items[0].surplus > 0 ? shape(items[0]) : null })),
        topLeagueWide: all.slice(0, a.limit ?? 15).map(shape),
      };
    })
  );

  server.registerTool(
    "draft_plan",
    {
      title: "Draft plan",
      description:
        "Builds a pick-by-pick plan for next year's draft: simulates many full drafts in the league's exact setup (keepers, traded picks, draft-slot odds, each manager's past drafting habits) for several opening strategies, picks the one that leaves the best roster and lists who is usually there at each pick. Takes 10-40 seconds. Uses market rankings (uploaded rankings from the app aren't used here).",
      inputSchema: {
        league_id: leagueId,
        team,
        draft_slot: z.number().int().min(1).optional().describe("Assume this draft slot (1 = first pick). Leave empty to use the league's real order if set, else the likeliest slot."),
        depth: z.enum(["quick", "standard"]).optional().describe("quick = 30 drafts per strategy (default), standard = 60."),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    run(async (a: { league_id?: string; team?: string; draft_slot?: number; depth?: "quick" | "standard" }) => {
      const id = leagueIdOf(a.league_id, d);
      const setup = await buildDraftRoomSetup({ sleeperLeagueId: id, seed: `${id}|draft-room`, sleeperUsername: d.sleeperUsername });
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
        keepersAssumed: setup.keepers.map((k) => ({ team: teamName(k.teamId), player: k.player.name, round: k.round, source: k.source })),
        managerHistorySeasons: setup.historySeasons,
        strategies: plan.strategies.map((s) => ({ strategy: s.label, avgPointsPerWeek: r1(s.mean), worst10pct: r1(s.downside), avgFinishRank: r1(s.finish), top3Pct: Math.round(s.top3 * 100) })),
        bestStrategy: plan.best.label,
        picks: plan.rows.map((row) => ({
          pick: `${row.round}.${String(row.overall - (row.round - 1) * n).padStart(2, "0")}`,
          overall: row.overall,
          positions: row.positions.slice(0, 3).map((p) => `${p.position} ${Math.round(p.share * 100)}%`),
          usualTargets: row.targets.map((t) => `${t.player.name} (${t.player.position}, taken ${Math.round(t.share * 100)}%, there ${Math.round(t.available * 100)}%)`),
          likelyStillThere: row.likelyThere.map((x) => `${x.player.name} (${x.player.position}, ${Math.round(x.available * 100)}%)`),
          pivot: row.pivot,
        })),
        draftsSimulatedPerStrategy: plan.runs,
      };
    })
  );
}

export const SERVER_INSTRUCTIONS = INSTRUCTIONS;
