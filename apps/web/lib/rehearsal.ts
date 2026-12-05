// Draft-night dress rehearsal: practise a whole draft on Draft day before the
// real one. You make your own picks (against a pick clock if you want); every
// other team either repeats what it really drafted in that Sleeper draft (and
// when you've taken their player, picks by its manager's habits instead) or
// drafts by its habits from the start. Pure functions so they're easy to test:
// the page keeps your choices and calls playRehearsal after each one.

import { createRng, opponentPick, postDraftOdds, rosterScore, type ManagerProfile, type RoomPlayer } from "@fantasy-labs/engine";
import { buildLiveState, type LiveInput, type LivePick, type LiveState } from "./liveDraft";

export type RehearsalOpponents = "real" | "habits";

/** One of your rehearsal picks. */
export type MyRehearsalPick = {
  playerId: string;
  /** The coach's top pick at that moment (null if you picked before it finished). */
  coachTopId: string | null;
  coachTopName: string | null;
  seconds: number;
  /** The pick clock ran out and the coach's top pick was made for you. */
  timedOut: boolean;
};

export type RehearsalInput = Omit<LiveInput, "picks" | "upTo" | "userTeam"> & {
  /** The real Sleeper picks of this draft (none yet for an upcoming draft). */
  realPicks: readonly LivePick[];
  myTeam: string;
  /** Your picks so far, by overall pick number. */
  mine: Readonly<Record<number, MyRehearsalPick>>;
  opponents: RehearsalOpponents;
  /** Each manager's drafting habits (Draft day setup.profiles). */
  profiles: Record<string, ManagerProfile | null>;
  seed: string;
};

export type RehearsalRun = {
  /** Every pick so far, as Sleeper would list them (keepers first). */
  picks: LivePick[];
  /** The board after those picks: on the clock is your next pick, or null once the draft is over. */
  state: LiveState;
  /** Overall picks where the real player was gone (usually because you took him) and the team picked by its habits instead. */
  changed: number[];
  done: boolean;
};

/**
 * Plays the draft forward from your picks so far until it's your turn again
 * (or the draft ends). Same inputs give the same draft, so the page can call
 * this again after each of your picks.
 */
export function playRehearsal(input: RehearsalInput): RehearsalRun {
  const draft = { ...input.draft, status: "drafting" };
  const real = new Map<number, LivePick>();
  const picks: LivePick[] = [];
  for (const p of input.realPicks) {
    if (p.is_keeper) picks.push(p);
    else real.set(p.pick_no, p);
  }
  const poolIds = new Set(input.pool.map((p) => p.id));
  const rounds = input.draft.settings.rounds ?? 15;
  const changed: number[] = [];
  const build = () => buildLiveState({ ...input, draft, picks, userTeam: input.myTeam });

  let state = build();
  for (let guard = 0; guard < 1000 && state.onClock; guard++) {
    const clock = state.onClock;
    let player: RoomPlayer | null = null;
    let meta: LivePick["metadata"] = null;
    if (clock.teamId === input.myTeam) {
      const mine = input.mine[clock.overall];
      if (!mine) break;
      player = state.available.find((p) => p.id === mine.playerId) ?? null;
      if (!player) break; // Not on the board any more: wait for a new choice.
    } else {
      const theirs = input.opponents === "real" ? real.get(clock.overall) : undefined;
      const taken = new Set(picks.map((p) => p.player_id));
      if (theirs && !taken.has(theirs.player_id) && (state.available.some((p) => p.id === theirs.player_id) || !poolIds.has(theirs.player_id))) {
        player = state.available.find((p) => p.id === theirs.player_id) ?? null;
        meta = theirs.metadata ?? null;
      } else {
        if (theirs) changed.push(clock.overall);
        const profile = state.inLeague ? input.profiles[clock.teamId] ?? null : null;
        const rng = createRng(`${input.seed}|${clock.overall}`);
        player = state.available.length ? opponentPick(state.available, state.rosters[clock.teamId] ?? [], profile, clock.round, rounds, rng) : null;
      }
      if (!player && theirs && !poolIds.has(theirs.player_id)) {
        // Their real pick isn't in our player list (an unprojected rookie, say): repeat it as is.
        picks.push({ ...theirs, roster_id: rosterId(clock.teamId, state.inLeague) });
        state = build();
        continue;
      }
    }
    if (!player) break;
    picks.push({
      pick_no: clock.overall,
      round: clock.round,
      draft_slot: 0,
      roster_id: rosterId(clock.teamId, state.inLeague),
      player_id: player.id,
      is_keeper: false,
      metadata: meta ?? { first_name: player.name, position: player.position ?? undefined, team: player.team ?? undefined },
    });
    state = build();
  }
  return { picks, state, changed, done: !state.onClock };
}

function rosterId(teamId: string, inLeague: boolean): number | string | null {
  return inLeague && /^\d+$/.test(teamId) ? Number(teamId) : null;
}

export type RehearsalReport = {
  myScore: number;
  /** Your real roster from this Sleeper draft (null when you didn't draft in it, or it hasn't happened). */
  realScore: number | null;
  /** Your title odds with the rehearsal rosters, and with the real rosters. */
  myTitlePct: number | null;
  realTitlePct: number | null;
  myRank: number | null;
  teams: number;
  picks: number;
  followedCoach: number;
  /** Picks where the coach had finished and gave a top pick. */
  coachAsked: number;
  timedOut: number;
  avgSeconds: number;
  slowest: number;
};

/** How the rehearsal went: your finished roster against the one you really drafted, and how often you went with the coach. */
export function rehearsalReport(args: {
  run: RehearsalRun;
  /** The real draft's board (buildLiveState with the real picks), for the comparison. */
  realState: LiveState | null;
  myTeam: string;
  mine: Readonly<Record<number, MyRehearsalPick>>;
  slots: readonly string[];
  replacement: Record<string, number>;
  season?: { playoffTeams?: number; pointsSeeds?: number; medianGame?: boolean };
  sims?: number;
  seed: string;
}): RehearsalReport {
  const { run, realState, myTeam, slots, replacement } = args;
  const myRoster = run.state.rosters[myTeam] ?? [];
  const realRoster = realState?.rosters[myTeam] ?? [];
  const realDrafted = realState && [...realState.made.values()].some((m) => !m.keeper && m.pick.teamId === myTeam);
  const sims = args.sims ?? 2000;
  const odds = run.state.inLeague ? postDraftOdds(run.state.rosters, slots, { ...(args.season ?? {}), sims, seed: args.seed }) : [];
  const realOdds = realDrafted && run.state.inLeague ? postDraftOdds(realState!.rosters, slots, { ...(args.season ?? {}), sims, seed: args.seed }) : [];
  const mineOdds = odds.find((o) => o.teamId === myTeam);
  const picks = Object.values(args.mine);
  const asked = picks.filter((p) => p.coachTopId);
  const seconds = picks.map((p) => p.seconds);
  return {
    myScore: rosterScore(myRoster, slots, replacement),
    realScore: realDrafted ? rosterScore(realRoster, slots, replacement) : null,
    myTitlePct: mineOdds?.titlePct ?? null,
    realTitlePct: realOdds.find((o) => o.teamId === myTeam)?.titlePct ?? null,
    myRank: mineOdds ? odds.indexOf(mineOdds) + 1 : null,
    teams: run.state.bySlot.length,
    picks: picks.length,
    followedCoach: asked.filter((p) => p.coachTopId === p.playerId).length,
    coachAsked: asked.length,
    timedOut: picks.filter((p) => p.timedOut).length,
    avgSeconds: seconds.length ? seconds.reduce((a, b) => a + b, 0) / seconds.length : 0,
    slowest: seconds.length ? Math.max(...seconds) : 0,
  };
}
