// Everything the Draft Room, Draft Plan and AI connector need to simulate next
// year's draft for a Sleeper league: player pool in market order, keepers,
// draft-slot odds (season sim + Royal Rumble), traded picks and each
// manager's drafting habits. Supabase-free so the AI connector can use it too;
// the API route passes in saved keepers and uploaded rankings.

import { boardSignals, boardTiers, riskTags, seasonBoomBust, type RiskInfo, DRAFT_BOARD_PRICE_FIX_STRENGTH, LEAGUE_CURVE_BLEND, marketPriceFix, leagueMarketOrder, positionPickCurve, replacementLevels, simulateRestOfSeason, type ManagerProfile, type PlayerFlags, type RoomPlayer } from "@fantasy-labs/engine";
import { ourProjections } from "@fantasy-labs/engine/our-projections";
import { buildKeeperRankings, loadSeasonModel } from "@/lib/seasonModel";
import type { LeagueRules } from "@/lib/leagueRules";
import { fetchLeagueSeasonChain, fetchSleeperDraftDetail, fetchSleeperDrafts, fetchSleeperDraftPicks, fetchSleeperRosters } from "@/lib/sleeper";
import { fetchTradedPicks } from "@/lib/sleeperSeason";
import { fetchInjuryReport, normalizePlayerName } from "@/lib/players";

const DRAFTABLE = new Set(["QB", "RB", "WR", "TE", "K", "DEF"]);

export type DraftRoomSetup = {
  leagueName: string;
  draftSeason: number;
  rounds: number;
  slots: string[];
  teams: { id: string; name: string }[];
  userTeam: string | null;
  /** The drafter's Sleeper user id (finds their slot in drafts outside the league, like Sleeper mocks). */
  userSleeperId: string | null;
  /** Sleeper league id the setup was built from. */
  sleeperLeagueId: string;
  players: RoomPlayer[];
  keepers: { teamId: string; round: number; source: "saved" | "projected"; player: RoomPlayer }[];
  /** Row per team (same order as `teams`): chance of each draft slot, from the season sim + Royal Rumble. */
  slotOdds: number[][];
  /** Team ids by slot when Sleeper already has next year's draft order. */
  realOrder: string[] | null;
  /** `${round}-${originalTeamId}` -> team that owns the pick now. */
  pickOwners: Record<string, string>;
  profiles: Record<string, ManagerProfile | null>;
  replacement: Record<string, number>;
  inSeason: boolean;
  historySeasons: number;
  /** The uploaded rankings used for the draft order of players, if any. */
  rankings: { name: string; matched: number; added: number } | null;
  /** Season rules for the post-draft outlook: playoff teams, points seeds, weekly median game. */
  season: { playoffTeams: number; pointsSeeds: number; medianGame: boolean };
};

function bucket(round: number): "early" | "mid" | "late" {
  return round <= 3 ? "early" : round <= 8 ? "mid" : "late";
}

/** Each current manager's drafting habits (positions by early/mid/late rounds) from the league's past Sleeper drafts. */
async function draftProfiles(sleeperLeagueId: string, ownerToTeam: Map<string, string>, names: Record<string, string>) {
  const profiles: Record<string, ManagerProfile> = {};
  const baseline: NonNullable<ManagerProfile["baseline"]> = { early: {}, mid: {}, late: {} };
  const drafts: (string | null)[][] = [];
  let seasons = 0;
  try {
    const chain = await fetchLeagueSeasonChain(sleeperLeagueId, 5);
    const results = await Promise.all(
      chain.map(async (l) => {
        const [picks, rosters] = await Promise.all([fetchSleeperDraftPicks(l.league_id).catch(() => []), fetchSleeperRosters(l.league_id).catch(() => [])]);
        return { picks, rosters };
      })
    );
    for (const { picks, rosters } of results) {
      if (!picks.length) continue;
      seasons += 1;
      const owner = new Map(rosters.map((r) => [r.roster_id, r.owner_id]));
      drafts.push([...picks].sort((a, b) => a.pick_no - b.pick_no).filter((p) => !p.is_keeper).map((p) => p.metadata?.position ?? null));
      for (const pick of picks) {
        if (pick.is_keeper) continue;
        const bpos = pick.metadata?.position;
        if (bpos) baseline[bucket(pick.round)][bpos] = (baseline[bucket(pick.round)][bpos] ?? 0) + 1;
        const ownerId = owner.get(pick.roster_id);
        const teamId = ownerId ? ownerToTeam.get(ownerId) : undefined;
        const pos = pick.metadata?.position;
        if (!teamId || !pos) continue;
        const p = (profiles[teamId] ??= { key: teamId, name: names[teamId] ?? teamId, early: {}, mid: {}, late: {}, keeper_rounds: [] });
        const b = bucket(pick.round);
        p[b][pos] = (p[b][pos] ?? 0) + 1;
      }
    }
  } catch {
    // No history: opponents follow the market order.
  }
  for (const p of Object.values(profiles)) p.baseline = baseline;
  return { profiles, seasons, curve: positionPickCurve(drafts) };
}

export type RankingEntry = { rank: number | null; adp: number | null; player_name_clean: string; position: string | null; team: string | null; sleeper_player_id: string | null };

/**
 * Re-orders the player pool by an uploaded ranking. Ranked players keep their
 * Sleeper projection; ranked players Sleeper doesn't project yet (rookies)
 * get the projection of the player at the same position rank. Unranked
 * players follow, in projection order.
 */
function applyRankings(pool: RoomPlayer[], entries: RankingEntry[], replacement: Record<string, number>) {
  const byId = new Map(pool.map((p) => [p.id, p]));
  const byName = new Map(pool.map((p) => [`${normalizePlayerName(p.name)}|${p.position}`, p]));
  const byNameOnly = new Map(pool.map((p) => [normalizePlayerName(p.name), p]));
  const weeklyByPos = new Map<string, number[]>();
  for (const p of pool) {
    const list = weeklyByPos.get(p.position ?? "?") ?? [];
    list.push(p.weekly);
    weeklyByPos.set(p.position ?? "?", list);
  }
  for (const list of weeklyByPos.values()) list.sort((a, b) => b - a);
  const sorted = [...entries].sort((a, b) => (a.rank ?? a.adp ?? 1e9) - (b.rank ?? b.adp ?? 1e9));
  const posRank = new Map<string, number>();
  const ordered: RoomPlayer[] = [];
  const used = new Set<string>();
  let matched = 0;
  let added = 0;
  for (const e of sorted) {
    const pos = (e.position ?? "").replace(/\d+$/, "").toUpperCase().replace("DST", "DEF").replace("D/ST", "DEF");
    const k = (posRank.get(pos) ?? 0) + 1;
    posRank.set(pos, k);
    const name = normalizePlayerName(e.player_name_clean);
    let p = (e.sleeper_player_id && byId.get(e.sleeper_player_id)) || byName.get(`${name}|${pos}`) || byNameOnly.get(name);
    if (p && used.has(p.id)) continue;
    if (p) matched += 1;
    else {
      if (!DRAFTABLE.has(pos)) continue;
      const weekly = weeklyByPos.get(pos)?.[k - 1] ?? 0;
      if (weekly <= 0) continue;
      p = {
        id: e.sleeper_player_id || `rank:${name}`,
        sleeper_player_id: e.sleeper_player_id,
        name: e.player_name_clean,
        position: pos,
        team: e.team,
        weekly: Math.round(weekly * 10) / 10,
        value: Math.round(Math.max(0, (weekly - (replacement[pos] ?? 0)) * 17 * 0.85)),
        rank: 0,
      };
      added += 1;
    }
    used.add(p.id);
    ordered.push(p);
  }
  for (const p of pool) if (!used.has(p.id)) ordered.push(p);
  return { ordered, matched, added };
}

/**
 * Draft-day flags for next year's draft. When the projections file is already
 * for the draft season (preseason), use its flags; before that, "short season"
 * comes from last season's games (so far, once it has started).
 */
function draftFlags(draftSeason: number): Record<string, PlayerFlags> {
  const out: Record<string, PlayerFlags> = {};
  for (const [id, p] of Object.entries(ourProjections.players)) {
    if (ourProjections.season === draftSeason) {
      if (p.flags) out[id] = p.flags;
      continue;
    }
    const l = p.last;
    if (l && l.season === draftSeason - 1 && l.g_prev !== undefined && l.season_weeks) out[id] = { missed_last_season: l.g_prev < (10 / 17) * l.season_weeks };
  }
  return out;
}

/** Last season's stats for the draft-board flags, only when they really are the season before the draft. */
function lastSeasonStats(draftSeason: number) {
  const last: Parameters<typeof boardSignals>[1] = {};
  for (const [id, p] of Object.entries(ourProjections.players)) if (p.last?.season === draftSeason - 1) last[id] = p.last;
  return last;
}

/**
 * The half-strength price fix (engine DRAFT_BOARD_PRICE_FIX_STRENGTH): trims the
 * projection of veterans coming off a short season and of late-round rookies.
 * Players must be in board order; returns them re-sorted by `score`.
 */
export function applyPriceFixes(players: RoomPlayer[], flags: Record<string, PlayerFlags>, score: (p: RoomPlayer) => number) {
  players.forEach((p, i) => {
    const m = marketPriceFix(flags[p.sleeper_player_id ?? p.id], i + 1, DRAFT_BOARD_PRICE_FIX_STRENGTH);
    if (m !== 1) p.weekly = Math.round(p.weekly * m * 10) / 10;
  });
  return players.sort((a, b) => score(b) - score(a));
}

/**
 * Risk-tag inputs for next year's draft. When the projections file is already
 * for the draft season (preseason), it has everything; before that, this
 * season's games so far count as the most recent season, and new team / new
 * head coach aren't known yet.
 */
export function draftRiskInfo(draftSeason: number): Record<string, RiskInfo> {
  const out: Record<string, RiskInfo> = {};
  const fileSeason = ourProjections.season;
  for (const [id, p] of Object.entries(ourProjections.players)) {
    const r = p.risk;
    if (!r) continue;
    if (fileSeason === draftSeason) {
      out[id] = { age: r.age, gamesShare: r.games, newTeam: r.new_team, newCoach: r.new_coach };
    } else if (fileSeason === draftSeason - 1) {
      const l = p.last;
      const now = l && l.season === fileSeason && l.g_prev !== undefined && l.season_weeks ? Math.min(1, l.g_prev / l.season_weeks) : null;
      out[id] = { age: r.age === null ? null : r.age + 1, gamesShare: [now, r.games[0], r.games[1]] };
    }
  }
  return out;
}

/**
 * Tiers, draft-board flags (engine draft/signals.ts), risk tags and season
 * boom / bust odds (engine projections/boomBust.ts). Display only: they never
 * change a player's value or board order (docs/backtests/market-signals.md,
 * docs/backtests/boom-bust.md). `kept` = players already kept, so a player's
 * draft spot at his position counts them.
 */
export function annotateBoard(players: RoomPlayer[], draftSeason: number, flags = draftFlags(draftSeason), risk = draftRiskInfo(draftSeason), kept: readonly RoomPlayer[] = []) {
  const signals = boardSignals(players, lastSeasonStats(draftSeason), flags);
  const tiers = boardTiers(players);
  const posCount = new Map<string, number>();
  for (const p of players) {
    p.tier = tiers.get(p.id);
    const pos = p.position ?? "?";
    const k = (posCount.get(pos) ?? 0) + 1;
    posCount.set(pos, k);
    const keptAhead = kept.filter((x) => x.position === pos && x.weekly >= p.weekly).length;
    const info = risk[p.sleeper_player_id ?? p.id];
    const r = info ? riskTags(pos, info) : { keys: [], tags: [] };
    const f = flags[p.sleeper_player_id ?? p.id];
    const bb = seasonBoomBust(pos, k + keptAhead, [...r.keys, ...(f?.missed_last_season ? (["short_season"] as const) : []), ...(f?.rookie ? (["rookie"] as const) : [])]);
    if (bb) p.boomBust = bb;
    const s = [...(signals.get(p.id) ?? []), ...r.tags];
    if (s.length) p.signals = s;
  }
}

export type DraftSetupInput = {
  sleeperLeagueId: string;
  seed: string;
  leagueName?: string;
  /** Sleeper username of the person drafting (sets userTeam). */
  sleeperUsername?: string | null;
  /** Keepers saved on the Keepers page; other teams get their best projected keeper. */
  savedKeepers?: { sleeper_user_id: string | null; manager_name: string | null; player_name: string; round: number }[] | null;
  /** An uploaded ranking that sets the order players come off the board. */
  rankings?: { name: string; entries: RankingEntry[] } | null;
  /** The league's saved rules (lib/leagueRules); left out = defaults. */
  rules?: Partial<LeagueRules> | null;
};

export async function buildDraftRoomSetup(input: DraftSetupInput): Promise<DraftRoomSetup> {
  const [model, tradedPicks, sleeperUser, injuries] = await Promise.all([
    loadSeasonModel(input.sleeperLeagueId, input.seed, input.rules),
    fetchTradedPicks(input.sleeperLeagueId),
    input.sleeperUsername
      ? fetch(`https://api.sleeper.app/v1/user/${encodeURIComponent(input.sleeperUsername)}`)
          .then((r) => (r.ok ? r.json() : null))
          .catch(() => null)
      : Promise.resolve(null),
    fetchInjuryReport(),
  ]);
  const { rosters, names, draftSeason, draftRounds: rounds, slots } = model;
  const teams = rosters.map((r) => ({ id: String(r.roster_id), name: names[r.roster_id]?.name ?? `Team ${r.roster_id}` }));
  const ownerToTeam = new Map(rosters.filter((r) => r.owner_id).map((r) => [r.owner_id as string, String(r.roster_id)]));
  const userTeam = sleeperUser?.user_id ? ownerToTeam.get(sleeperUser.user_id) ?? null : null;

  // Draft-slot odds: simulate the rest of the season, the loser bracket and the Royal Rumble.
  const n = rosters.length;
  const outlooks = model.inSeason ? simulateRestOfSeason(model.teams, model.simOptions) : null;
  const uniform = Array.from({ length: n }, () => 1 / n);
  const oddsFor = (rosterId: number) => outlooks?.find((o) => o.id === String(rosterId))?.slotOdds ?? uniform;
  const slotOdds = rosters.map((r) => oddsFor(r.roster_id));

  // Traded picks for next year's draft.
  const pickOwners: Record<string, string> = {};
  for (const t of tradedPicks) if (Number(t.season) === draftSeason) pickOwners[`${t.round}-${t.roster_id}`] = String(t.owner_id);
  const ownsRound = (rosterId: number, round: number) => (pickOwners[`${round}-${rosterId}`] ?? String(rosterId)) === String(rosterId);

  // The player pool, in market order: points per game above a replacement
  // starter at his position (kickers and defenses discounted, as leagues draft them last).
  const all: RoomPlayer[] = [];
  for (const [id, weekly] of model.weeklyAvg) {
    const p = model.info.get(id);
    if (!p || !DRAFTABLE.has(p.position) || weekly <= 0.5) continue;
    all.push({ id, sleeper_player_id: id, name: p.name, position: p.position, team: p.team, weekly: Math.round(weekly * 10) / 10, value: Math.round(model.nextSeasonValue(id)), rank: 0 });
  }
  const teamNames = Object.fromEntries(teams.map((t) => [t.id, t.name]));
  const { profiles, seasons, curve } = await draftProfiles(input.sleeperLeagueId, ownerToTeam, teamNames);
  const flags = draftFlags(draftSeason);
  const prelim = replacementLevels(all, slots, n);
  const prelimScore = (p: RoomPlayer) => (p.weekly - (prelim[p.position ?? ""] ?? 0)) * (p.position === "K" || p.position === "DEF" ? 0.35 : 1);
  applyPriceFixes(all.sort((a, b) => prelimScore(b) - prelimScore(a)), flags, prelimScore);
  const replacement = replacementLevels(all, slots, n);
  const marketScore = (p: RoomPlayer) => (p.weekly - (replacement[p.position ?? ""] ?? 0)) * (p.position === "K" || p.position === "DEF" ? 0.35 : 1);
  all.sort((a, b) => marketScore(b) - marketScore(a));
  let pool = all.slice(0, Math.max(300, n * rounds * 2));

  // Optional: the user's uploaded rankings set the order players come off the board.
  let rankingInfo: DraftRoomSetup["rankings"] = null;
  if (input.rankings?.entries.length) {
    const { ordered, matched, added } = applyRankings(all, input.rankings.entries, replacement);
    pool = ordered.slice(0, Math.max(300, n * rounds * 2));
    rankingInfo = { name: input.rankings.name, matched, added };
  }
  const byId = new Map(pool.map((p) => [p.id, p]));
  const byName = new Map(pool.map((p) => [normalizePlayerName(p.name), p]));

  // Keepers: the ones saved on the Keepers page; for other teams, their best projected keeper.
  const keepers: DraftRoomSetup["keepers"] = [];
  const hasSaved = new Set<string>();
  for (const k of input.savedKeepers ?? []) {
    const teamId = k.sleeper_user_id ? ownerToTeam.get(k.sleeper_user_id) : teams.find((t) => t.name === k.manager_name)?.id;
    const player = byName.get(normalizePlayerName(k.player_name));
    if (!teamId || !player) continue;
    keepers.push({ teamId, round: k.round, source: "saved", player });
    hasSaved.add(teamId);
  }
  if (model.keepers > 0) {
    const rankings = buildKeeperRankings(model, oddsFor, ownsRound);
    for (const [rosterId, items] of rankings) {
      const teamId = String(rosterId);
      if (hasSaved.has(teamId)) continue;
      for (const item of items.filter((i) => i.surplus > 0 && i.ownsPick).slice(0, model.keepers)) {
        const player = byId.get(item.playerId);
        if (player) keepers.push({ teamId, round: item.costRound, source: "projected", player });
      }
    }
  }
  const keptIds = new Set(keepers.map((k) => k.player.id));
  let players = pool.filter((p) => !keptIds.has(p.id));
  // Without uploaded rankings, bend the value order toward where this league
  // actually drafts each position (its past drafts, keepers left out), as
  // tuned in docs/backtests/opponent-picks.md.
  if (!rankingInfo) players = leagueMarketOrder(players, curve, LEAGUE_CURVE_BLEND);
  players.forEach((p, i) => (p.rank = i + 1));
  annotateBoard(players, draftSeason, flags, draftRiskInfo(draftSeason), keepers.map((k) => k.player));
  // Injury tags: display only, after the order is set.
  for (const p of [...players, ...keepers.map((k) => k.player)]) {
    const inj = injuries.get(p.sleeper_player_id ?? p.id);
    if (inj) p.injury = inj;
  }

  // Sleeper's own draft order, once next year's draft is set up.
  let realOrder: string[] | null = null;
  try {
    const drafts = await fetchSleeperDrafts(input.sleeperLeagueId);
    const next = drafts.find((d) => d.status !== "complete");
    if (next) {
      const detail = await fetchSleeperDraftDetail(next.draft_id);
      if (Number(detail.season) === draftSeason && detail.slot_to_roster_id && Object.keys(detail.slot_to_roster_id).length === n) {
        realOrder = Array.from({ length: n }, (_, i) => String(detail.slot_to_roster_id![String(i + 1)]));
      }
    }
  } catch {
    // Use the simulated order.
  }


  const setup: DraftRoomSetup = {
    leagueName: input.leagueName ?? model.sleeperLeague.name,
    draftSeason,
    rounds,
    slots,
    teams,
    userTeam,
    userSleeperId: sleeperUser?.user_id ?? null,
    sleeperLeagueId: input.sleeperLeagueId,
    players,
    keepers,
    slotOdds,
    realOrder,
    pickOwners,
    profiles: Object.fromEntries(teams.map((t) => [t.id, profiles[t.id] ?? null])),
    replacement,
    inSeason: model.inSeason,
    historySeasons: seasons,
    rankings: rankingInfo,
    season: {
      playoffTeams: model.settings.playoff_teams || 6,
      pointsSeeds: model.rules.pointsSeeds,
      medianGame: model.settings.league_average_match === 1,
    },
  };
  return setup;
}
