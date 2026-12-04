// The live draft coach for Claude: reads the league's Sleeper draft as it
// happens and returns what Draft day shows (whose pick it is, the best pick
// for you with the rest of the draft played out, who's likely still there at
// your next pick, your roster and needs), plus every team's title odds once
// the draft is over.

import { injuryForTool } from "@/lib/injuries";
import type { SupabaseClient } from "@supabase/supabase-js";
import { availabilityAtNextPick, postDraftOdds, recommendPick, starterImpact } from "@fantasy-labs/engine";
import { buildDraftRoomSetup } from "./draftSetup";
import { discoverDrafts, fetchDraftFeed, pickDraft } from "./draftDiscovery";
import { fetchSavedRules } from "./leagueRules";
import { buildLiveState, buildPool, parseDraftId, rosterNeeds, slotLabel } from "./liveDraft";

const r1 = (n: number) => Math.round(n * 10) / 10;
const pct = (p: number) => Math.round(p * 100);

export async function liveDraftAdvice(
  supabase: SupabaseClient,
  league: { id: string; name: string; sleeper_league_id: string; sleeper_username: string | null },
  opts: { draft?: string; team?: string } = {}
) {
  const discovery = await discoverDrafts(league.sleeper_league_id, league.sleeper_username);
  const draftId = (opts.draft && parseDraftId(opts.draft)) || pickDraft(discovery)?.draftId;
  if (!draftId) return { status: "no_draft", message: "Sleeper has no draft for this league yet. Once the commissioner creates next season's draft, ask again (or pass a Sleeper mock draft link to practice)." };

  const { data: savedKeepers } = await supabase.from("keepers").select("sleeper_user_id, manager_name, player_name, round").eq("league_id", league.id);
  const [setup, feed] = await Promise.all([
    buildDraftRoomSetup({
      sleeperLeagueId: league.sleeper_league_id,
      seed: `${league.id}|draft-room`,
      leagueName: league.name,
      sleeperUsername: league.sleeper_username,
      savedKeepers,
      rules: await fetchSavedRules(supabase, league.id),
    }),
    fetchDraftFeed(draftId),
  ]);
  if (!feed) return { status: "no_draft", message: `Sleeper doesn't have draft ${draftId}.` };

  const pool = buildPool(setup);
  const teamIdFor = (q?: string) => {
    if (!q) return null;
    const s = q.trim().toLowerCase();
    return setup.teams.find((t) => t.id === s || t.name.toLowerCase() === s)?.id ?? setup.teams.find((t) => t.name.toLowerCase().includes(s))?.id ?? null;
  };
  const state = buildLiveState({
    setup,
    draft: feed.draft,
    picks: feed.picks,
    tradedPicks: feed.tradedPicks,
    pool,
    leagueIds: discovery.leagueIds.length ? discovery.leagueIds : [setup.sleeperLeagueId],
    userTeam: teamIdFor(opts.team),
  });
  const n = state.bySlot.length || 12;
  const rounds = state.board.length / Math.max(1, n);
  const label = (p: { round: number; overall: number }) => `${p.round}.${String(p.overall - (p.round - 1) * n).padStart(2, "0")}`;
  const teamName = (id: string) => (id.startsWith("slot-") ? `Slot ${id.slice(5)}` : setup.teams.find((t) => t.id === id)?.name ?? `Team ${id}`);
  const userTeam = state.userTeam;
  const roster = (userTeam && state.rosters[userTeam]) || [];
  const profiles = state.inLeague ? setup.profiles : {};
  const fit = (p: (typeof pool)[number]) => starterImpact(p, roster, setup.slots, setup.replacement);
  const myTurn = !!state.onClock && state.onClock.teamId === userTeam;
  const nextIdx = userTeam ? state.remaining.findIndex((p) => p.teamId === userTeam) : -1;

  const base = {
    status: feed.draft.status,
    draft: { id: draftId, season: feed.draft.season, picksMade: state.made.size, totalPicks: state.board.length },
    onTheClock: state.onClock ? { pick: label(state.onClock), team: teamName(state.onClock.teamId) } : null,
    yourTeam: userTeam ? teamName(userTeam) : null,
    yourNextPick: nextIdx >= 0 ? { pick: label(state.remaining[nextIdx]), picksAway: nextIdx } : null,
    yourRoster: roster.map((p) => ({ name: p.name, position: p.position, pointsPerGame: r1(p.weekly) })),
    stillNeed: rosterNeeds(roster, setup.slots).map(slotLabel),
    recentPicks: state.recent.map((m) => ({ pick: label(m.pick), team: teamName(m.pick.teamId), player: m.player.name, position: m.player.position })),
    bestAvailable: state.available.slice(0, 15).map((p) => ({ name: p.name, position: p.position, team: p.team, pointsPerGame: r1(p.weekly), addsToYourLineup: r1(fit(p)), injury: injuryForTool(p.injury) ?? undefined })),
    expectedKeepersNotInSleeperYet: state.pendingKeepers.map((k) => ({ team: teamName(k.pick.teamId), player: k.player.name, round: k.pick.round })),
  };

  if (feed.draft.status === "complete") {
    const odds = postDraftOdds(state.rosters, setup.slots, { ...setup.season, sims: 2000, seed: draftId });
    return {
      ...base,
      afterTheDraft: odds.map((o) => ({ team: teamName(o.teamId), starterPointsPerWeek: r1(o.weekly), playoffPct: Math.round(o.playoffPct), titlePct: r1(o.titlePct) })),
      method: "Draft finished. afterTheDraft = 2,000 simulated seasons with the rosters as drafted (players at projected points per game, league playoff size and rules), instead of letter grades. No injuries, byes or waiver moves: a rough first look.",
    };
  }
  if (!userTeam) return { ...base, message: "Couldn't tell which team is the user's in this draft; pass team." };

  let recommendation = null;
  if (myTurn) {
    const rec = recommendPick({ available: state.available, rosters: state.rosters, picks: state.remaining, userTeam, profiles, slots: setup.slots, rounds, replacement: setup.replacement, rollouts: 30, seed: `${draftId}|${state.made.size}` });
    recommendation = rec.results.slice(0, 5).map((r) => ({
      player: r.player.name,
      position: r.player.position,
      rosterPointsPerWeekAtEndOfDraft: r1(r.finalScore),
      addsToLineupNow: r1(r.impact),
      chanceStillThereAtNextPickPct: r.survival === null ? null : pct(r.survival),
    }));
  }
  const avail = availabilityAtNextPick({ available: state.available, rosters: state.rosters, picks: state.remaining, userTeam, profiles, rounds, rollouts: 200, seed: `${draftId}|${state.made.size}` });
  const scored = state.available.slice(0, 60).map((p) => ({ p, c: avail.chance.get(p.id) ?? 0, f: fit(p) }));
  return {
    ...base,
    yourTurn: myTurn,
    recommendation,
    likelyStillThereAtYourNextPick: scored.filter((x) => x.c >= 0.5).sort((a, b) => b.f - a.f).slice(0, 6).map((x) => ({ player: x.p.name, position: x.p.position, chancePct: pct(x.c), addsToLineup: r1(x.f) })),
    probablyGoneBeforeYourNextPick: scored.filter((x) => x.c < 0.5 && x.f > 0.5).sort((a, b) => b.f - a.f).slice(0, 4).map((x) => ({ player: x.p.name, position: x.p.position, chancePct: pct(x.c) })),
    method:
      "Live from Sleeper. recommendation (only when it's the user's turn): each option drafted, then the rest of the draft played out 30 times with every manager picking by their real habits; rosterPointsPerWeekAtEndOfDraft is the starting lineup the user ends up with. Availability: the picks before the user's next one played out 200 times. Points are projected per game in the league's scoring.",
  };
}
