// Late-season plan for one team, shared by the Waivers page and Claude's
// playoff_plan tool: playoff-week pickups, DEF/K streamers, handcuffs for your
// running backs and blocking pickups against your likely playoff opponents.
// See packages/engine/src/season/playoffPlan.ts and docs/backtests/start-sit-strategy.md.

import {
  bestProjectedLineup,
  findHandcuffs,
  meetingsByWeek,
  rankBlocks,
  rankPickups,
  simulateRestOfSeason,
  SLOT_ELIGIBILITY,
  type PlayerRef,
  type Stance,
  type WeeklyPlayer,
} from "@fantasy-labs/engine";
import { fetchRbDepthChart } from "./players";
import { loadSeasonModel } from "./seasonModel";
import { fetchWeekProjections, type WeekProjection } from "./sleeperSeason";
import type { LeagueRules } from "./leagueRules";

const r1 = (n: number) => Math.round(n * 10) / 10;

/** One plain sentence on how to set the lineup this week, from the win chance with the projection lineup. */
export function stanceAdvice(stance: Stance, winPct: number): string {
  const pct = Math.round(winPct);
  const tieBreak =
    " Only use this to break near-ties: on 88,000 real team-weeks, benching a clearly higher projection for floor or ceiling didn't win more games.";
  if (stance === "underdog")
    return `You're the underdog (about ${pct}% with your highest-projected lineup), so between two players who project about the same, start the one with the bigger ceiling.${tieBreak}`;
  if (stance === "favored")
    return `You're favored (about ${pct}% with your highest-projected lineup), so between two players who project about the same, start the one with the safer floor.${tieBreak}`;
  return `This one is close (about ${pct}% with your highest-projected lineup), so just start your highest projections; floor and ceiling barely change the odds.`;
}

export const STYLE_LABEL: Record<string, string> = {
  upside: "more upside",
  safer: "safer floor",
  better: "better on both",
  worse: "lower on both",
};

export type PlayoffPlan = Awaited<ReturnType<typeof buildPlayoffPlan>>;

export async function buildPlayoffPlan(sleeperLeagueId: string, myRosterId: number, savedRules?: Partial<LeagueRules> | null) {
  const model = await loadSeasonModel(sleeperLeagueId, `${sleeperLeagueId}|playoff-plan`, savedRules);
  const { info, slots, rosters, names, settings } = model;
  const playoffStart = settings.playoff_week_start || 15;
  const label = (id: string) => info.get(id)?.name ?? id;
  const teamName = (rid: number | string) => names[Number(rid)]?.name ?? `Team ${rid}`;
  const owner = new Map<string, number>();
  for (const r of rosters) for (const pid of r.players ?? []) owner.set(pid, r.roster_id);
  const myRoster = rosters.find((r) => r.roster_id === myRosterId);
  if (!myRoster) throw new Error("That team isn't in this league.");
  const weeks = model.playoffWeeks;
  if (!model.inSeason || weeks.length === 0) {
    return { available: false as const, message: "The fantasy playoffs are over (or the season hasn't started), so there's no playoff plan to make." };
  }
  const weekNumbers = weeks.map((w) => w.week);
  const proj = (pid: string, week: number) => weeks.find((w) => w.week === week)?.projections.get(pid) ?? 0;
  // Each playoff week's opponent for every player (Sleeper's projection rows carry it).
  const weekRows = await Promise.all(weekNumbers.map((w) => fetchWeekProjections(model.state.season, w).catch(() => new Map<string, WeekProjection>())));
  const vs = (pid: string, week: number) => weekRows[weekNumbers.indexOf(week)]?.get(pid)?.opponent ?? null;

  // Chance of facing each team in each playoff round (same sim as season_outlook, plus meeting bookkeeping).
  const outlooks = simulateRestOfSeason(model.teams, { ...model.simOptions, sims: 2000, focusTeam: String(myRosterId) });
  const mine = outlooks.find((o) => o.id === String(myRosterId));
  const roundWeeks = Array.from({ length: mine?.meetFocusPct?.length ?? 0 }, (_, r) => playoffStart + r);

  const reserve = new Set([...(myRoster.reserve ?? []), ...(myRoster.taxi ?? [])]);
  const myPlayers: PlayerRef[] = (myRoster.players ?? []).filter((pid) => !reserve.has(pid)).map((pid) => ({ id: pid, position: info.get(pid)?.position ?? "?" }));
  const myIds = new Set(myRoster.players ?? []);
  const rosterFull = myPlayers.length >= slots.filter((s) => s !== "IR" && s !== "TAXI").length;
  const startable = new Set(slots.flatMap((s) => (s === "K" || s === "DEF" ? [s] : SLOT_ELIGIBILITY[s] ?? [])));
  const playoffTotal = (pid: string) => weekNumbers.reduce((s, w) => s + proj(pid, w), 0);
  const freeAgents = [...info.values()]
    .filter((p) => !owner.has(p.playerId) && startable.has(p.position) && !(p.injuryStatus && ["IR", "Out", "Sus", "PUP", "NA"].includes(p.injuryStatus)))
    .sort((a, b) => playoffTotal(b.playerId) - playoffTotal(a.playerId))
    .slice(0, 80)
    .map((p) => ({ id: p.playerId, position: p.position }));

  const byWeek = (pid: string) => weekNumbers.map((w) => ({ week: w, projection: r1(proj(pid, w)), opponent: vs(pid, w) }));

  // 1. Pickups for the playoff weeks only.
  const pickups = rankPickups(myPlayers, freeAgents.filter((p) => p.position !== "K" && p.position !== "DEF"), weeks, slots, { rosterFull, limit: 8 }).map((p) => ({
    player: label(p.player.id),
    playerId: p.player.id,
    position: p.player.position,
    nflTeam: info.get(p.player.id)?.team ?? null,
    pointsAddedInPlayoffs: r1(p.netPoints),
    weeksHeWouldStart: p.weeksStarting,
    drop: p.drop ? label(p.drop.player.id) : null,
    byWeek: byWeek(p.player.id),
  }));

  // 2. DEF / K streamers, week by week, against what you have.
  const streamers = (["DEF", "K"] as const)
    .filter((pos) => slots.includes(pos))
    .map((pos) => {
      const mineAtPos = myPlayers.filter((p) => p.position === pos);
      return {
        position: pos,
        weeks: weekNumbers.map((w) => {
          const best = [...mineAtPos].sort((a, b) => proj(b.id, w) - proj(a.id, w))[0];
          const options = freeAgents
            .filter((p) => p.position === pos)
            .sort((a, b) => proj(b.id, w) - proj(a.id, w))
            .slice(0, 3)
            .map((p) => ({ player: label(p.id), projection: r1(proj(p.id, w)), opponent: vs(p.id, w) }));
          return {
            week: w,
            yours: best ? { player: label(best.id), projection: r1(proj(best.id, w)), opponent: vs(best.id, w) } : null,
            bestAvailable: options,
            upgrade: best && options[0] ? r1(options[0].projection - proj(best.id, w)) : options[0]?.projection ?? 0,
          };
        }),
      };
    });

  // 3. Handcuffs for the RBs you start in the playoffs.
  const startingRbs = new Set<string>();
  for (const w of weeks) {
    const lineup = bestProjectedLineup(
      myPlayers.map((p): WeeklyPlayer => ({ id: p.id, position: p.position, projection: w.projections.get(p.id) ?? 0 })),
      slots
    );
    for (const s of lineup) if (s.player && s.player.position === "RB" && s.player.projection > 0) startingRbs.add(s.player.id);
  }
  const depth = await fetchRbDepthChart().catch(() => []);
  const depthById = new Map(depth.map((d) => [d.id, d]));
  const handcuffs = findHandcuffs([...startingRbs], depth, myIds).map((h) => {
    const held = owner.get(h.backupId);
    return {
      forYourRb: label(h.starterId),
      starterId: h.starterId,
      backupId: h.backupId,
      backup: depthById.get(h.backupId)?.name ?? label(h.backupId),
      nflTeam: depthById.get(h.backupId)?.team ?? null,
      depthChartSpot: h.depthOrder,
      injuryStatus: depthById.get(h.backupId)?.injuryStatus ?? null,
      status: held === undefined ? "free agent" : `on ${teamName(held)}`,
      available: held === undefined,
      playoffProjectionAsBackup: r1(playoffTotal(h.backupId)),
    };
  });

  // 4. Blocking: free agents your likely playoff opponents would start against you.
  const opponents = outlooks
    .filter((o) => o.id !== String(myRosterId))
    .map((o) => ({
      id: o.id,
      players: model.teams.find((t) => t.id === o.id)?.players ?? [],
      meetByWeek: meetingsByWeek(o.meetFocusPct, roundWeeks),
    }));
  const blocks = rankBlocks(freeAgents, opponents, weeks, slots, { limit: 6 }).map((b) => {
    const forMe = rankPickups(myPlayers, [b.player], weeks, slots, { rosterFull, includeAll: true, limit: 1 })[0];
    return {
      player: label(b.player.id),
      playerId: b.player.id,
      position: b.player.position,
      nflTeam: info.get(b.player.id)?.team ?? null,
      expectedPointsDeniedToOpponents: r1(b.expectedPointsDenied),
      wouldHelp: b.helps.slice(0, 3).map((h) => ({
        team: teamName(h.teamId),
        chanceYouPlayThemPct: Math.round(h.meetPct),
        pointsHeAddsToThemIfYouMeet: r1(h.pointsAdded),
      })),
      alsoHelpsYou: forMe ? r1(forMe.netPoints) : 0,
    };
  });

  const likelyOpponents = outlooks
    .filter((o) => o.id !== String(myRosterId) && (o.meetFocusPct ?? []).some((p) => p >= 2))
    .map((o) => ({ team: teamName(o.id), byRound: (o.meetFocusPct ?? []).map((p, r) => ({ week: roundWeeks[r], chancePct: Math.round(p) })) }))
    .sort((a, b) => b.byRound.reduce((s, x) => s + x.chancePct, 0) - a.byRound.reduce((s, x) => s + x.chancePct, 0))
    .slice(0, 6);

  const budget = settings.waiver_budget || 100;
  return {
    available: true as const,
    team: teamName(myRosterId),
    playoffWeeks: weekNumbers,
    playoffPct: mine ? Math.round(mine.playoffPct) : null,
    faabLeft: settings.waiver_type === 2 ? budget - (myRoster.settings.waiver_budget_used ?? 0) : null,
    pickups,
    streamers,
    handcuffs,
    blocks,
    likelyOpponents,
  };
}
