import Link from "next/link";
import AccuracyLink from "../accuracy-link";
import { redirect, notFound } from "next/navigation";
import { TeamSelect } from "@/components/team-select";
import { findMyRoster } from "@/lib/homeWeek";
import { bestProjectedLineup, SLOT_ELIGIBILITY, sourceDisagreement, startSitAdvice, swapStyle, weekBoomThresholds, type SourceDisagreement, type WeeklyPlayer } from "@fantasy-labs/engine";
import { WeekOutlook } from "@/components/week-outlook";
import { stanceAdvice, STYLE_LABEL } from "@/lib/lateSeason";
import { createClient } from "@/lib/supabase/server";
import { InjuryTag } from "@/components/injury-tag";
import { PlayerName } from "@/components/player-card";
import { withLiveStatus, type InjuryInfo } from "@/lib/injuries";
import { fetchInjuryReport } from "@/lib/players";
import { logPredictions } from "@/lib/ledger/log";
import { fetchGameStatus, lockLabel, withGameState } from "@/lib/gameLocks";
import { startSitPredictions } from "@/lib/ledger/predictions";
import { buildManagerNameLookup, fetchSleeperLeague, fetchSleeperRosters, fetchSleeperUsers } from "@/lib/sleeper";
import {
  fetchMatchups,
  currentWeek,
  fetchNflState,
  fetchWeekProjections,
  ourWeekPointsFor,
  projectedPoints,
  sleeperProjectedPoints,
  WILL_NOT_PLAY,
  type WeekProjection,
} from "@/lib/sleeperSeason";

export const dynamic = "force-dynamic";

type Row = WeeklyPlayer & { name: string; team: string | null; opponent: string | null; status: string | null; injury?: InjuryInfo | null; note?: string; split?: SourceDisagreement | null };

function toPlayer(id: string, proj: WeekProjection | undefined, scoring: Record<string, number>, report: Map<string, InjuryInfo>): Row {
  if (!proj) {
    return { id, name: id, position: "?", projection: 0, team: null, opponent: null, status: null, note: "No game this week" };
  }
  const out = proj.injuryStatus !== null && WILL_NOT_PLAY.has(proj.injuryStatus);
  return {
    id,
    name: proj.name || id,
    position: proj.position,
    projection: out ? 0 : projectedPoints(proj.stats, scoring, proj.position, proj.ours, proj.espnStats),
    team: proj.team,
    opponent: proj.opponent,
    status: proj.injuryStatus,
    injury: withLiveStatus(report.get(id), proj.injuryStatus),
    note: out ? `${proj.injuryStatus}: not expected to play` : undefined,
    split: out || !proj.ours ? null : sourceDisagreement(sleeperProjectedPoints(proj.stats, scoring, proj.position), ourWeekPointsFor(proj.ours, scoring, proj.position), proj.position),
  };
}

/** Small tag when our model and Sleeper's differ by 2+ points (hover for the numbers). */
function SplitTag({ split }: { split?: SourceDisagreement | null }) {
  if (!split) return null;
  return (
    <span title={split.note} className="ml-2 rounded bg-white/10 px-1.5 py-0.5 text-xs text-fg-muted">
      Our model {split.gap > 0 ? "+" : ""}{split.gap.toFixed(1)} vs Sleeper
    </span>
  );
}

/** "Played: 3.4 pts (locked)" once a player's game has kicked off. */
function LockTag({ p }: { p: Row }) {
  const label = lockLabel(p);
  if (!label) return null;
  return <span className="ml-2 rounded bg-white/10 px-1.5 py-0.5 text-xs text-fg-muted">{label}</span>;
}

const fmt = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const signed = (n: number) => `${n >= 0 ? "+" : ""}${fmt(n)}`;

export default async function StartSitPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { week?: string; team?: string };
}) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: league } = await supabase
    .from("leagues")
    .select("id, name, sleeper_league_id, sleeper_username")
    .eq("id", params.id)
    .eq("user_id", user.id)
    .single();
  if (!league) notFound();

  const [state, sleeperLeague, rosters, users] = await Promise.all([
    fetchNflState(),
    fetchSleeperLeague(league.sleeper_league_id),
    fetchSleeperRosters(league.sleeper_league_id),
    fetchSleeperUsers(league.sleeper_league_id),
  ]);
  const week = Number(searchParams.week) || currentWeek(state);
  const names = buildManagerNameLookup(users, rosters);

  // Your team: the one picked in the URL, else the roster owned by your saved Sleeper username.
  const ownRosterId = findMyRoster(users, rosters, league.sleeper_username);
  const myRosterId = Number(searchParams.team) || ownRosterId;

  const base = `/leagues/${league.id}/season/start-sit`;
  const weekHref = (w: number) => `${base}?${myRosterId ? `team=${myRosterId}&` : ""}week=${w}`;
  const teamPicker = (
    <div className="mb-6">
      <TeamSelect
        teams={rosters.map((r) => ({ rosterId: r.roster_id, name: names[r.roster_id]?.name ?? `Team ${r.roster_id}` }))}
        value={myRosterId}
        myRosterId={ownRosterId}
        placeholder="Which team is yours?"
      />
    </div>
  );

  const header = (
    <>
      <AccuracyLink leagueId={league.id} />
      <h1 className="mb-1 mt-3 text-xl font-semibold">Start / sit: week {week}</h1>
      <div className="mb-4 flex gap-3 text-sm text-fg-subtle">
        {week > 1 && <Link href={weekHref(week - 1)} className="hover:underline">&larr; Week {week - 1}</Link>}
        <Link href={weekHref(week + 1)} className="hover:underline">Week {week + 1} &rarr;</Link>
      </div>
    </>
  );

  if (!myRosterId) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10">
        {header}
        <p className="mb-3 text-sm text-fg-muted">Which team is yours?</p>
        {teamPicker}
      </main>
    );
  }

  const [matchups, projections, injuryReport, games] = await Promise.all([
    fetchMatchups(league.sleeper_league_id, week),
    fetchWeekProjections(state.season, week),
    fetchInjuryReport(Number(state.season)),
    fetchGameStatus(state.season, week),
  ]);
  const scoring = sleeperLeague.scoring_settings ?? {};
  const slots = sleeperLeague.roster_positions ?? [];

  const mine = matchups.find((m) => m.roster_id === myRosterId);
  const myRoster = rosters.find((r) => r.roster_id === myRosterId);
  const myIds = mine?.players ?? myRoster?.players ?? [];
  const opp = mine?.matchup_id ? matchups.find((m) => m.matchup_id === mine.matchup_id && m.roster_id !== myRosterId) : undefined;

  // Players whose game has kicked off are locked where Sleeper has them and count the points they've scored.
  const roster = myIds.map((id) => { const p = toPlayer(id, projections.get(id), scoring, injuryReport); return withGameState(p, p.team, games, mine); });
  const oppPlayers = (opp?.players ?? []).map((id) => { const p = toPlayer(id, projections.get(id), scoring, injuryReport); return withGameState(p, p.team, games, opp); });
  // Opponent: the lineup they have set; if they haven't set one, their best projected lineup.
  const oppSet = (opp?.starters ?? []).filter((id) => id && id !== "0");
  const oppStarters = oppSet.length
    ? oppPlayers.filter((p) => oppSet.includes(p.id))
    : bestProjectedLineup(oppPlayers, slots).flatMap((s) => (s.player ? [s.player as Row] : []));

  if (!opp) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10">
        {header}
        {teamPicker}
        <p className="text-sm text-fg-muted">No matchup found for this team in week {week} (bye week, or the schedule isn&apos;t set).</p>
      </main>
    );
  }

  const advice = startSitAdvice(roster, slots, oppStarters, { sims: 6000, seed: `${league.id}|${week}`, current: mine?.starters });
  const lockedCount = roster.filter((p) => p.locked).length;
  // What a top-12 week (top-6 QB/TE) takes this week, from every projected player's range.
  const boomAt = weekBoomThresholds([...projections.entries()].map(([id, p]) => toPlayer(id, p, scoring, injuryReport)));
  const byId = new Map(roster.map((p) => [p.id, p]));
  const changedIn = new Set(advice.changes.map((c) => c.in.id));
  const currentStarters = new Set((mine?.starters ?? []).filter((id) => id && id !== "0"));
  const starterIds = new Set(advice.lineup.flatMap((s) => (s.player ? [s.player.id] : [])));
  const lineupDiffers = currentStarters.size > 0 && [...starterIds].some((id) => !currentStarters.has(id));
  const bench = roster.filter((p) => !starterIds.has(p.id)).sort((a, b) => b.projection - a.projection);
  // Tap a player: side by side with the swaps that make sense (bench options for a starter's slot,
  // the starters a bench player could replace), up to 3, most likely first.
  const fits = (slot: string, pos: string) => (slot === "K" || slot === "DEF" ? slot === pos : (SLOT_ELIGIBILITY[slot] ?? []).includes(pos));
  const slotLabel = (slot: string) => slot.replace("SUPER_FLEX", "superflex").replace("REC_FLEX", "flex").replace("WRRB_FLEX", "flex").replace("FLEX", "flex");
  const benchOptionsFor = (slot: string) =>
    bench.filter((b) => b.projection > 0 && !b.locked && fits(slot, b.position)).slice(0, 3).map((b) => ({ id: b.id, name: b.name, label: "bench" }));
  const startersFor = (p: Row) =>
    advice.lineup
      .flatMap((s) => (s.player && fits(s.slot, p.position) ? [{ slot: s.slot, player: byId.get(s.player.id)! }] : []))
      .filter((s) => s.player && !s.player.locked)
      .sort((x, y) => x.player.projection - y.player.projection)
      .slice(0, 3)
      .map((s) => ({ id: s.player.id, name: s.player.name, label: `starting ${slotLabel(s.slot)}` }));
  const closeCalls = advice.alternatives.filter((a) => a.winDelta > -3).slice(0, 6);
  await logPredictions(
    supabase,
    user.id,
    "web",
    startSitPredictions(
      { sleeperLeagueId: league.sleeper_league_id, season: Number(state.season), week },
      { rosterId: myRosterId, label: names[myRosterId]?.name, opponentRosterId: opp.roster_id, set: [...currentStarters], started: [...roster, ...oppStarters].some((p) => p.locked) },
      advice
    )
  );

  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      {header}
      {teamPicker}

      <section className="mb-6 rounded-xl border border-white/10 bg-white/5 p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <h2 className="text-lg font-medium">
            {fmt(advice.winPct)}% to beat {names[opp.roster_id]?.name ?? "your opponent"}
          </h2>
          <span className="text-sm text-fg-muted">
            You {fmt(advice.myMean)} vs {fmt(advice.oppMean)} projected
          </span>
        </div>
        <p className="mt-1 text-sm text-fg-muted">
          Your likely range: {fmt(advice.myRange[0])} to {fmt(advice.myRange[1])} points (10th to 90th percentile).
          {advice.changes.length > 0
            ? ` Starting by projection alone gives ${fmt(advice.projectedLineupWinPct)}%. The changes below raise it.`
            : " The lineup that maximizes projected points is also the one most likely to win."}
        </p>
        <p className="mt-2 text-sm text-fg-muted">{stanceAdvice(advice.stance, advice.projectedLineupWinPct)}</p>
        {lockedCount > 0 && (
          <p className="mt-2 text-sm text-fg-muted">
            {lockedCount} of your players {lockedCount === 1 ? "has" : "have"} already played or {lockedCount === 1 ? "is" : "are"} playing, so Sleeper has them locked.
            They stay where they are and count the points they&apos;ve scored.
          </p>
        )}
        {lineupDiffers && (
          <p className="mt-2 rounded-md bg-warn-500/15 px-3 py-2 text-sm text-warn-200">
            Your lineup in Sleeper doesn&apos;t match this one yet.
          </p>
        )}
      </section>

      {advice.changes.length > 0 && (
        <section className="mb-6">
          <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-fg-subtle">Recommended changes</h3>
          <ul className="space-y-2 text-sm">
            {advice.changes.map((c) => (
              <li key={`${c.out.id}-${c.in.id}`} className="rounded-lg bg-accent-500/10 px-3 py-2">
                Start <b><PlayerName id={c.in.id} name={byId.get(c.in.id)?.name ?? c.in.id} compareWith={[{ id: c.out.id, name: byId.get(c.out.id)?.name ?? c.out.id, label: "swap" }]} /></b> over <PlayerName id={c.out.id} name={byId.get(c.out.id)?.name ?? c.out.id} compareWith={[{ id: c.in.id, name: byId.get(c.in.id)?.name ?? c.in.id, label: "swap" }]} /> at {c.slot}: {signed(c.winDelta)}% win chance
                {c.projectionDelta < 0 && ` even though he projects ${fmt(-c.projectionDelta)} fewer points`}.
                <span className="ml-2 rounded bg-white/10 px-1.5 py-0.5 text-xs text-fg-muted">{STYLE_LABEL[swapStyle(c.out, c.in)]}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mb-6">
        <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-fg-subtle">Start</h3>
        <table className="w-full text-sm">
          <tbody>
            {advice.lineup.map((s, i) => {
              const p = s.player ? byId.get(s.player.id) : null;
              return (
                <tr key={i} className={`border-t border-white/10 ${p && changedIn.has(p.id) ? "bg-accent-500/10" : ""}`}>
                  <td className="w-20 py-2 text-fg-subtle">{s.slot.replace("_", " ")}</td>
                  <td className="py-2">
                    {p ? <PlayerName id={p.id} name={p.name} compareWith={benchOptionsFor(s.slot)} /> : <span className="text-fg-subtle">Empty</span>}
                    {p && <LockTag p={p} />}
                    {p && !p.final && <InjuryTag injury={p.injury} status={p.status} />}
                    {p && !p.locked && <SplitTag split={p.split} />}
                    {p && !p.final && <WeekOutlook projection={p.projection} position={p.position} boomAt={boomAt[p.position]} />}
                  </td>
                  <td className="py-2 text-fg-subtle">{p ? `${p.team ?? ""}${p.opponent ? ` vs ${p.opponent}` : ""}` : ""}</td>
                  <td className="py-2 text-right">{p ? fmt(p.final ? p.actual ?? 0 : p.projection) : ""}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </section>

      {closeCalls.length > 0 && (
        <section className="mb-6">
          <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-fg-subtle">Closest alternatives</h3>
          <ul className="space-y-1 text-sm text-fg-muted">
            {closeCalls.map((c) => (
              <li key={`${c.out.id}-${c.in.id}`}>
                {byId.get(c.in.id)?.name} instead of {byId.get(c.out.id)?.name}: {signed(c.winDelta)}% win chance
                <span className="text-fg-subtle"> ({signed(c.projectionDelta)} projected, {STYLE_LABEL[swapStyle(c.out, c.in)]})</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className="mb-6">
        <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-fg-subtle">Bench</h3>
        <table className="w-full text-sm text-fg-muted">
          <tbody>
            {bench.map((p) => (
              <tr key={p.id} className="border-t border-white/10">
                <td className="w-20 py-2 text-fg-subtle">{p.position}</td>
                <td className="py-2">
                  <PlayerName id={p.id} name={p.name} compareWith={startersFor(p)} />
                  <LockTag p={p} />
                  {!p.final && <InjuryTag injury={p.injury} status={p.status} />}
                  {!p.locked && <SplitTag split={p.split} />}
                  {p.note && !p.locked && <span className="ml-2 text-xs text-warn-300">{p.note}</span>}
                  {!p.final && <WeekOutlook projection={p.projection} position={p.position} boomAt={boomAt[p.position]} />}
                </td>
                <td className="py-2 text-right">{fmt(p.final ? p.actual ?? 0 : p.projection)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <p className="text-xs text-fg-subtle">
        Projections: Sleeper, rescored with your league&apos;s settings. Each player&apos;s week is simulated 6,000 times using how
        real games from 2018 to 2025 compared with expectations at his position. Opponent uses the lineup they&apos;ve set in Sleeper
        (or their best projected lineup if none). Players listed Out, IR or suspended count as 0. Once a player&apos;s game kicks
        off he&apos;s locked where Sleeper has him: a finished game counts exactly what he scored, and a game in progress never
        counts less than his points so far. Under each player: the bar is
        his likely range (8 in 10 weeks land in the shaded part), the white mark is our over/under line and the green mark is
        what a boom week (top-12 at his position, top-6 QB/TE) takes. Boom and dud (under half his projection) chances come from
        that same range; hover for the odds.
      </p>
    </main>
  );
}
