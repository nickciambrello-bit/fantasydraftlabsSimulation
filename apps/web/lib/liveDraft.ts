// Draft day: turns a real Sleeper draft (as it happens) into the Draft Room's
// view of the board: whose pick it is, who's been taken, every team's roster,
// keepers still to come, and the picks left. Pure functions (no fetching) so
// they're easy to test; the page polls Sleeper and calls buildLiveState.

import { placeKeepers, rosterScore, type BoardPick, type RoomPick, type RoomPlayer } from "@fantasy-labs/engine";
import { bestProjectedLineup, SLOT_ELIGIBILITY } from "@fantasy-labs/engine";
import type { DraftRoomSetup } from "@/lib/draftSetup";

export type LiveDraft = {
  draft_id: string;
  league_id: string | null;
  season: string;
  status: string; // pre_draft | drafting | paused | complete
  type: string; // snake | linear | auction
  settings: { teams?: number; rounds?: number; reversal_round?: number };
  draft_order: Record<string, number> | null; // Sleeper user id -> slot
  slot_to_roster_id: Record<string, number> | null;
  metadata?: { name?: string; description?: string } | null;
  start_time?: number | null;
};

export type LivePick = {
  pick_no: number;
  round: number;
  draft_slot: number;
  roster_id: number | string | null;
  player_id: string;
  picked_by?: string | null;
  is_keeper: boolean | null;
  metadata?: { first_name?: string; last_name?: string; position?: string; team?: string } | null;
};

export type LiveTradedPick = { season: string; round: number; roster_id: number; owner_id: number };

/** Pulls the draft id out of a pasted Sleeper link (sleeper.com/draft/nfl/123...) or a bare id. */
export function parseDraftId(text: string): string | null {
  const m = text.trim().match(/(\d{15,22})/);
  return m ? m[1] : null;
}

/** Team id of each draft slot: roster ids for a league draft, "slot-N" for a draft outside the league (e.g. a Sleeper mock). */
export function slotTeams(draft: LiveDraft, inLeague: boolean): string[] {
  const n = draft.settings.teams ?? Object.keys(draft.slot_to_roster_id ?? {}).length ?? 0;
  return Array.from({ length: n }, (_, i) => {
    const roster = inLeague ? draft.slot_to_roster_id?.[String(i + 1)] : undefined;
    return roster != null ? String(roster) : `slot-${i + 1}`;
  });
}

/**
 * Every pick of the draft in order. Snake reverses each round; Sleeper's
 * "third round reversal" flips direction again from that round on; linear
 * never reverses. `ownerOf` moves traded picks to their new team.
 */
export function draftBoard(
  bySlot: readonly string[],
  rounds: number,
  opts: { type?: string; reversalRound?: number; ownerOf?: (round: number, original: string) => string } = {}
): BoardPick[] {
  const n = bySlot.length;
  const ownerOf = opts.ownerOf ?? ((_r: number, t: string) => t);
  const out: BoardPick[] = [];
  for (let round = 1; round <= rounds; round++) {
    let forward = opts.type === "linear" ? true : round % 2 === 1;
    if (opts.type !== "linear" && opts.reversalRound && opts.reversalRound > 0 && round >= opts.reversalRound) forward = !forward;
    for (let i = 0; i < n; i++) {
      const original = forward ? bySlot[i] : bySlot[n - 1 - i];
      out.push({ overall: (round - 1) * n + i + 1, round, teamId: ownerOf(round, original), original });
    }
  }
  return out;
}

const LATE = new Set(["K", "DEF"]);

/** The setup's player pool plus its expected keepers, in market order (a keeper who isn't kept goes back on the board). */
export function buildPool(setup: Pick<DraftRoomSetup, "players" | "keepers" | "replacement">): RoomPlayer[] {
  const score = (p: RoomPlayer) => (p.weekly - (setup.replacement[p.position ?? ""] ?? 0)) * (LATE.has(p.position ?? "") ? 0.35 : 1);
  const pool = setup.players.map((p) => ({ ...p }));
  const ids = new Set(pool.map((p) => p.id));
  for (const k of setup.keepers) {
    if (ids.has(k.player.id)) continue;
    ids.add(k.player.id);
    const p = { ...k.player };
    const at = pool.findIndex((x) => score(x) < score(p));
    pool.splice(at < 0 ? pool.length : at, 0, p);
  }
  pool.forEach((p, i) => (p.rank = i + 1));
  return pool;
}

/** A drafted player who isn't in our pool (rookie Sleeper doesn't project yet, retired player in an old draft). */
function placeholder(pick: LivePick): RoomPlayer {
  const m = pick.metadata ?? {};
  return {
    id: pick.player_id,
    sleeper_player_id: pick.player_id,
    name: [m.first_name, m.last_name].filter(Boolean).join(" ") || `Player ${pick.player_id}`,
    position: m.position ?? null,
    team: m.team ?? null,
    weekly: 0,
    value: 0,
    rank: 0,
  };
}

export type Made = { pick: BoardPick; player: RoomPlayer; keeper: boolean; known: boolean };

export type LiveState = {
  /** Team id in each draft slot. */
  bySlot: string[];
  board: BoardPick[];
  /** Overall pick number -> the pick made there. */
  made: Map<number, Made>;
  /** Players on the board right now, market order. */
  available: RoomPlayer[];
  rosters: Record<string, RoomPlayer[]>;
  /** Expected keepers not yet entered in Sleeper, held off the board in their keeper round. */
  pendingKeepers: { pick: BoardPick; player: RoomPlayer }[];
  /** The picks still to be made, the one on the clock first (pending keeper picks left out). */
  remaining: BoardPick[];
  onClock: BoardPick | null;
  userTeam: string | null;
  /** The most recent picks, newest first. */
  recent: Made[];
  inLeague: boolean;
  /** False while Sleeper hasn't set the draft order (teams show as slots). */
  orderSet: boolean;
};

export type LiveInput = {
  setup: Pick<DraftRoomSetup, "players" | "keepers" | "replacement" | "draftSeason" | "sleeperLeagueId" | "userTeam" | "userSleeperId" | "pickOwners">;
  draft: LiveDraft;
  picks: readonly LivePick[];
  tradedPicks?: readonly LiveTradedPick[];
  /** Pool from buildPool (pass it in so it's built once). */
  pool: readonly RoomPlayer[];
  /** League ids that count as this league (this season and next season's renewal). */
  leagueIds: readonly string[];
  /** Override for which team is yours. */
  userTeam?: string | null;
  /** Replay: only picks up to this overall number count as made (keepers always do). */
  upTo?: number | null;
};

export function buildLiveState(input: LiveInput): LiveState {
  const { setup, draft, pool } = input;
  const inLeague = !!draft.league_id && input.leagueIds.includes(draft.league_id);
  const bySlot = slotTeams(draft, inLeague);
  const rounds = draft.settings.rounds ?? 15;

  // Traded picks: the draft's own list, else the league's for that season.
  const owners: Record<string, string> = {};
  if (inLeague) {
    if (input.tradedPicks?.length) for (const t of input.tradedPicks) owners[`${t.round}-${t.roster_id}`] = String(t.owner_id);
    else if (Number(draft.season) === setup.draftSeason) Object.assign(owners, setup.pickOwners);
  }
  const board = draftBoard(bySlot, rounds, {
    type: draft.type,
    reversalRound: draft.settings.reversal_round,
    ownerOf: (round, original) => owners[`${round}-${original}`] ?? original,
  });
  const byOverall = new Map(board.map((p) => [p.overall, p]));

  const poolById = new Map(pool.map((p) => [p.id, p]));
  const made = new Map<number, Made>();
  const taken = new Set<string>();
  for (const lp of [...input.picks].sort((a, b) => a.pick_no - b.pick_no)) {
    const keeper = !!lp.is_keeper;
    if (input.upTo != null && !keeper && lp.pick_no > input.upTo) continue;
    const slot = byOverall.get(lp.pick_no);
    if (!slot) continue;
    // Sleeper says who actually made the pick; trust it over our traded-pick map.
    const teamId = inLeague && lp.roster_id != null ? String(lp.roster_id) : slot.teamId;
    const pick = teamId === slot.teamId ? slot : { ...slot, teamId };
    const known = poolById.get(lp.player_id);
    made.set(lp.pick_no, { pick, player: known ?? placeholder(lp), keeper, known: !!known });
    taken.add(lp.player_id);
  }

  // Expected keepers (saved or projected) for the upcoming draft, until Sleeper shows them.
  const pendingKeepers: LiveState["pendingKeepers"] = [];
  const upcoming = inLeague && Number(draft.season) === setup.draftSeason;
  if (upcoming) {
    const teamsWithKeeper = new Set([...made.values()].filter((m) => m.keeper).map((m) => m.pick.teamId));
    const want = setup.keepers.filter((k) => !teamsWithKeeper.has(k.teamId) && !taken.has(k.player.id));
    const open = board.filter((p) => !made.has(p.overall)).map((p) => ({ ...p, keeper: undefined }));
    placeKeepers(open, want.map((k) => ({ ...k, player: poolById.get(k.player.id) ?? k.player })));
    for (const p of open) if (p.keeper) pendingKeepers.push({ pick: p, player: p.keeper });
  }
  const pendingIds = new Set(pendingKeepers.map((k) => k.player.id));
  const pendingAt = new Set(pendingKeepers.map((k) => k.pick.overall));

  const rosters: Record<string, RoomPlayer[]> = Object.fromEntries(bySlot.map((t) => [t, []]));
  for (const m of [...made.values()]) (rosters[m.pick.teamId] ??= []).push(m.player);
  for (const k of pendingKeepers) (rosters[k.pick.teamId] ??= []).push(k.player);

  const available = pool.filter((p) => !taken.has(p.id) && !pendingIds.has(p.id));
  const remaining = board.filter((p) => !made.has(p.overall) && !pendingAt.has(p.overall));

  let userTeam = input.userTeam ?? null;
  if (!userTeam) {
    if (inLeague && setup.userTeam && bySlot.includes(setup.userTeam)) userTeam = setup.userTeam;
    else if (setup.userSleeperId && draft.draft_order?.[setup.userSleeperId]) userTeam = bySlot[draft.draft_order[setup.userSleeperId] - 1] ?? null;
  }

  const recent = [...made.values()].filter((m) => !m.keeper).sort((a, b) => b.pick.overall - a.pick.overall).slice(0, 8);
  return { bySlot, board, made, available, rosters, pendingKeepers, remaining, onClock: draft.status === "complete" && input.upTo == null ? null : remaining[0] ?? null, userTeam, recent, inLeague, orderSet: !inLeague || !!draft.slot_to_roster_id };
}

/** Starting spots your roster can't fill yet (an empty spot plays a waiver-level player). */
export function rosterNeeds(roster: readonly RoomPlayer[], slots: readonly string[]): string[] {
  const lineup = bestProjectedLineup(
    roster.map((p) => ({ id: p.id, position: p.position ?? "?", projection: p.weekly })),
    slots
  );
  return lineup.filter((s) => !s.player).map((s) => s.slot);
}

export function slotLabel(slot: string): string {
  return ({ SUPER_FLEX: "Superflex", WRRB_FLEX: "W/R flex", REC_FLEX: "W/T flex", FLEX: "Flex" } as Record<string, string>)[slot] ?? slot;
}

/** Positions that can fill a slot (for the "fits a need" tag). */
export function slotFits(slot: string): readonly string[] {
  if (slot === "K" || slot === "DEF") return [slot];
  return SLOT_ELIGIBILITY[slot] ?? [];
}

export { rosterScore };
export type { RoomPick };
