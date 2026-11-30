import { NextResponse } from "next/server";
import { replacementLevels, simulateRestOfSeason, type ManagerProfile, type RoomPlayer } from "@fantasy-labs/engine";
import { createClient } from "@/lib/supabase/server";
import { buildKeeperRankings, loadSeasonModel } from "@/lib/seasonModel";
import { fetchLeagueSeasonChain, fetchSleeperDraftDetail, fetchSleeperDrafts, fetchSleeperDraftPicks, fetchSleeperRosters } from "@/lib/sleeper";
import { fetchTradedPicks } from "@/lib/sleeperSeason";
import { normalizePlayerName } from "@/lib/players";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const DRAFTABLE = new Set(["QB", "RB", "WR", "TE", "K", "DEF"]);

export type DraftRoomSetup = {
  leagueName: string;
  draftSeason: number;
  rounds: number;
  slots: string[];
  teams: { id: string; name: string }[];
  userTeam: string | null;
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
};

function bucket(round: number): "early" | "mid" | "late" {
  return round <= 3 ? "early" : round <= 8 ? "mid" : "late";
}

/** Each current manager's drafting habits (positions by early/mid/late rounds) from the league's past Sleeper drafts. */
async function draftProfiles(sleeperLeagueId: string, ownerToTeam: Map<string, string>, names: Record<string, string>) {
  const profiles: Record<string, ManagerProfile> = {};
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
      for (const pick of picks) {
        if (pick.is_keeper) continue;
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
  return { profiles, seasons };
}

type RankingEntry = { rank: number | null; adp: number | null; player_name_clean: string; position: string | null; team: string | null; sleeper_player_id: string | null };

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

export async function GET(request: Request, { params }: { params: { id: string } }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const { data: league } = await supabase
    .from("leagues")
    .select("id, name, sleeper_league_id, sleeper_username")
    .eq("id", params.id)
    .eq("user_id", user.id)
    .single();
  if (!league) return NextResponse.json({ error: "League not found." }, { status: 404 });

  try {
    const [model, tradedPicks, { data: savedKeepers }, sleeperUser] = await Promise.all([
      loadSeasonModel(league.sleeper_league_id, `${league.id}|draft-room`),
      fetchTradedPicks(league.sleeper_league_id),
      supabase.from("keepers").select("sleeper_user_id, manager_name, player_name, round").eq("league_id", league.id),
      league.sleeper_username
        ? fetch(`https://api.sleeper.app/v1/user/${encodeURIComponent(league.sleeper_username)}`)
            .then((r) => (r.ok ? r.json() : null))
            .catch(() => null)
        : Promise.resolve(null),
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
    const replacement = replacementLevels(all, slots, n);
    const marketScore = (p: RoomPlayer) => (p.weekly - (replacement[p.position ?? ""] ?? 0)) * (p.position === "K" || p.position === "DEF" ? 0.35 : 1);
    all.sort((a, b) => marketScore(b) - marketScore(a));
    let pool = all.slice(0, Math.max(300, n * rounds * 2));

    // Optional: the user's uploaded rankings set the order players come off the board.
    let rankingInfo: DraftRoomSetup["rankings"] = null;
    const rankingId = new URL(request.url).searchParams.get("rankings");
    if (rankingId) {
      const { data: source } = await supabase.from("ranking_sources").select("id, name").eq("id", rankingId).eq("user_id", user.id).single();
      if (source) {
        const { data: entries } = await supabase
          .from("ranking_entries")
          .select("rank, adp, player_name_clean, position, team, sleeper_player_id")
          .eq("ranking_source_id", source.id)
          .limit(1000);
        if (entries?.length) {
          const { ordered, matched, added } = applyRankings(all, entries, replacement);
          pool = ordered.slice(0, Math.max(300, n * rounds * 2));
          rankingInfo = { name: source.name, matched, added };
        }
      }
    }
    const byId = new Map(pool.map((p) => [p.id, p]));
    const byName = new Map(pool.map((p) => [normalizePlayerName(p.name), p]));

    // Keepers: the ones saved on the Keepers page; for other teams, their best projected keeper.
    const keepers: DraftRoomSetup["keepers"] = [];
    const hasSaved = new Set<string>();
    for (const k of savedKeepers ?? []) {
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
    const players = pool.filter((p) => !keptIds.has(p.id));
    players.forEach((p, i) => (p.rank = i + 1));

    // Sleeper's own draft order, once next year's draft is set up.
    let realOrder: string[] | null = null;
    try {
      const drafts = await fetchSleeperDrafts(league.sleeper_league_id);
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

    const teamNames = Object.fromEntries(teams.map((t) => [t.id, t.name]));
    const { profiles, seasons } = await draftProfiles(league.sleeper_league_id, ownerToTeam, teamNames);

    const setup: DraftRoomSetup = {
      leagueName: league.name,
      draftSeason,
      rounds,
      slots,
      teams,
      userTeam,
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
    };
    return NextResponse.json(setup);
  } catch (err: any) {
    return NextResponse.json({ error: err?.message ?? "Could not load the league from Sleeper." }, { status: 500 });
  }
}
