import Link from "next/link";
import AccuracyLink from "../accuracy-link";
import TradeNav from "../trade-nav";
import { redirect, notFound } from "next/navigation";
import {
  applyTrade,
  DEFAULT_PICK_RATE,
  evaluateTrade,
  expectedPickValue,
  keeperSurplus,
  simulateRestOfSeason,
  type LeagueTeam,
  type SimWeek,
  type TeamOutlook,
} from "@fantasy-labs/engine";
import { createClient } from "@/lib/supabase/server";
import { compareHref } from "@/lib/compare";
import { InjuryTag } from "@/components/injury-tag";
import { PlayerName } from "@/components/player-card";
import { withLiveStatus } from "@/lib/injuries";
import { logPredictions } from "@/lib/ledger/log";
import { outlookPredictions, tradePrediction } from "@/lib/ledger/predictions";
import { keeperCostRound, makeAgeOf, makeNextSeasonValue, rulesSimOptions, sleeperSimOptions } from "@/lib/seasonModel";
import { canKeep, describeDraftOrder, fetchSavedRules, resolveRules } from "@/lib/leagueRules";
import { fetchInjuryReport, fetchPlayerBirthDates } from "@/lib/players";
import { buildTradeContext, counterOffers, tradeQuery, tradeWorth, type FullTrade } from "@/lib/tradeTools";
import { buildManagerNameLookup, fetchSleeperDraftPicks, fetchSleeperLeague, fetchSleeperRosters, fetchSleeperUsers } from "@/lib/sleeper";
import {
  fetchMatchups,
  currentWeek,
  fetchNflState,
  fetchTradedPicks,
  fetchWeekProjections,
  projectedPoints,
  WILL_NOT_PLAY,
  type WeekProjection,
} from "@/lib/sleeperSeason";

export const dynamic = "force-dynamic";

const fmt = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const signed = (n: number) => `${n >= 0 ? "+" : ""}${fmt(n)}`;
const expectedSlot = (o: TeamOutlook | undefined) => (o ? o.slotOdds.reduce((s, p, i) => s + p * (i + 1), 0) : 0);
const list = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? v.split(",") : []).filter(Boolean);

export default async function TradePage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { team?: string; with?: string; give?: string | string[]; get?: string | string[]; pgive?: string | string[]; pget?: string | string[] };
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

  const [state, sleeperLeague, rosters, users, savedRules] = await Promise.all([
    fetchNflState(),
    fetchSleeperLeague(league.sleeper_league_id),
    fetchSleeperRosters(league.sleeper_league_id),
    fetchSleeperUsers(league.sleeper_league_id),
    fetchSavedRules(supabase, league.id),
  ]);
  const rules = resolveRules(savedRules, league.sleeper_league_id);
  const names = buildManagerNameLookup(users, rosters);
  const teamName = (rosterId: number) => names[rosterId]?.name ?? `Team ${rosterId}`;
  const settings = sleeperLeague.settings ?? {};
  const slots = sleeperLeague.roster_positions ?? [];
  const scoring = sleeperLeague.scoring_settings ?? {};
  const week = currentWeek(state);

  let myRosterId = Number(searchParams.team) || null;
  if (!myRosterId && league.sleeper_username) {
    const me = users.find((u) => u.display_name?.toLowerCase() === league.sleeper_username!.toLowerCase());
    myRosterId = rosters.find((r) => me && r.owner_id === me.user_id)?.roster_id ?? null;
  }
  const partnerId = Number(searchParams.with) || null;
  const base = `/leagues/${league.id}/season/trade`;

  const header = (
    <>
      <AccuracyLink leagueId={league.id} />
      <h1 className="mt-3 text-xl font-semibold">Trade calculator</h1>
      <TradeNav leagueId={league.id} team={myRosterId} active="calculator" />
    </>
  );
  const picker = (label: string, selected: number | null, href: (id: number) => string, skip?: number | null) => (
    <div className="mb-5">
      <p className="mb-2 text-sm text-fg-muted">{label}</p>
      <div className="flex flex-wrap gap-2 text-xs">
        {rosters
          .filter((r) => r.roster_id !== skip)
          .map((r) => (
            <Link
              key={r.roster_id}
              href={href(r.roster_id)}
              className={`rounded-md px-2 py-1 ${r.roster_id === selected ? "bg-accent-500/20 text-accent-200" : "bg-white/5 text-fg-muted hover:text-white"}`}
            >
              {teamName(r.roster_id)}
            </Link>
          ))}
      </div>
    </div>
  );

  const myRoster = rosters.find((r) => r.roster_id === myRosterId);
  if (!myRoster) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10">
        {header}
        {picker("Which team is yours?", null, (id) => `${base}?team=${id}`)}
      </main>
    );
  }
  const partner = rosters.find((r) => r.roster_id === partnerId && r.roster_id !== myRoster.roster_id);
  const partnerPicker = picker("Trade with", partner?.roster_id ?? null, (id) => `${base}?team=${myRoster.roster_id}&with=${id}`, myRoster.roster_id);
  if (!partner) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10">
        {header}
        {picker("Your team", myRoster.roster_id, (id) => `${base}?team=${id}`)}
        {partnerPicker}
      </main>
    );
  }

  // Remaining regular-season weeks (on the real schedule) and the playoff weeks.
  const playoffStart = settings.playoff_week_start || 15;
  const playoffTeams = settings.playoff_teams || 6;
  const rounds = Math.ceil(Math.log2(Math.max(2, playoffTeams)));
  const regularNumbers = Array.from({ length: Math.max(0, playoffStart - week) }, (_, i) => week + i);
  const playoffNumbers = Array.from({ length: rounds }, (_, i) => playoffStart + i).filter((w) => w >= week);
  const allNumbers = [...regularNumbers, ...playoffNumbers];

  const [projectionMaps, matchupLists, tradedPicks, draftPicks, birthDates, injuryReport] = await Promise.all([
    Promise.all(allNumbers.map((w) => fetchWeekProjections(state.season, w))),
    Promise.all(regularNumbers.map((w) => fetchMatchups(league.sleeper_league_id, w))),
    fetchTradedPicks(league.sleeper_league_id),
    fetchSleeperDraftPicks(league.sleeper_league_id).catch(() => []),
    fetchPlayerBirthDates().catch(() => new Map<string, string>()),
    fetchInjuryReport(Number(state.season)),
  ]);

  // Next season's draft picks: every team's own rounds, moved where they've been traded.
  const draftSeason = Number(state.season) + 1;
  const keepers = rules.keeperCount ?? settings.max_keepers ?? 0;
  const draftRounds = Math.min(20, slots.filter((s) => s !== "IR" && s !== "TAXI").length);
  const pickOwner = new Map<string, number>();
  for (const r of rosters) for (let round = 1; round <= draftRounds; round++) pickOwner.set(`${round}-${r.roster_id}`, r.roster_id);
  for (const t of tradedPicks) if (Number(t.season) === draftSeason && t.round <= draftRounds) pickOwner.set(`${t.round}-${t.roster_id}`, t.owner_id);
  const picksOf = (rosterId: number) =>
    [...pickOwner.entries()]
      .filter(([, owner]) => owner === rosterId)
      .map(([id]) => ({ id, round: Number(id.split("-")[0]), from: Number(id.split("-")[1]) }))
      .sort((a, b) => a.round - b.round || a.from - b.from);
  const pickLabel = (id: string) => {
    const [round, from] = id.split("-").map(Number);
    return `${draftSeason} round ${round}${pickOwner.get(id) === from ? "" : ` (${teamName(from)}'s)`}`;
  };
  const info = new Map<string, WeekProjection>();
  for (const map of projectionMaps) for (const [id, p] of map) if (!info.has(id)) info.set(id, p);
  const toWeek = (w: number, i: number, matchups: [string, string][]): SimWeek => ({
    week: w,
    matchups,
    projections: new Map(
      [...projectionMaps[i].values()].map((p) => [
        p.playerId,
        p.injuryStatus && WILL_NOT_PLAY.has(p.injuryStatus) ? 0 : projectedPoints(p.stats, scoring, p.position, p.ours, p.espnStats),
      ])
    ),
  });
  const regularWeeks = regularNumbers.map((w, i) => {
    const byMatchup = new Map<number, string[]>();
    for (const m of matchupLists[i]) {
      if (!m.matchup_id) continue;
      byMatchup.set(m.matchup_id, [...(byMatchup.get(m.matchup_id) ?? []), String(m.roster_id)]);
    }
    const pairs = [...byMatchup.values()].filter((p) => p.length === 2).map((p) => [p[0], p[1]] as [string, string]);
    return toWeek(w, i, pairs);
  });
  const playoffWeeks = playoffNumbers.map((w, j) => toWeek(w, regularNumbers.length + j, []));

  const teams: LeagueTeam[] = rosters.map((r) => {
    const reserve = new Set([...(r.reserve ?? []), ...(r.taxi ?? [])]);
    return {
      id: String(r.roster_id),
      players: (r.players ?? []).filter((id) => !reserve.has(id)).map((id) => ({ id, position: info.get(id)?.position ?? "?" })),
      wins: r.settings.wins ?? 0,
      losses: r.settings.losses ?? 0,
      ties: r.settings.ties ?? 0,
      pointsFor: (r.settings.fpts ?? 0) + (r.settings.fpts_decimal ?? 0) / 100,
      division: r.settings.division ?? 0,
    };
  });

  const ros = (id: string) => [...regularWeeks, ...playoffWeeks].reduce((s, w) => s + (w.projections.get(id) ?? 0), 0);
  const label = (id: string) => info.get(id)?.name ?? id;
  const sortByValue = (ids: string[]) => [...ids].sort((a, b) => ros(b) - ros(a));
  const myIds = sortByValue(teams.find((t) => t.id === String(myRoster.roster_id))!.players.map((p) => p.id));
  const theirIds = sortByValue(teams.find((t) => t.id === String(partner.roster_id))!.players.map((p) => p.id));
  const give = list(searchParams.give).filter((id) => myIds.includes(id));
  const get = list(searchParams.get).filter((id) => theirIds.includes(id));
  const myPicks = picksOf(myRoster.roster_id);
  const theirPicks = picksOf(partner.roster_id);
  const pgive = list(searchParams.pgive).filter((id) => myPicks.some((p) => p.id === id));
  const pget = list(searchParams.pget).filter((id) => theirPicks.some((p) => p.id === id));
  const simOptions = {
    slots,
    playoffTeams,
    regularWeeks,
    playoffWeeks,
    sims: 3000,
    seed: `${league.id}|${week}`,
    ...rulesSimOptions(rules, rosters.length, playoffTeams),
    ...sleeperSimOptions(settings),
  };
  const trade = { teamA: String(myRoster.roster_id), teamB: String(partner.roster_id), aGives: give, bGives: get };
  // Teams that end up over the roster limit drop their lowest-projected players.
  const rosterLimit = { size: slots.filter((s) => s !== "IR" && s !== "TAXI").length || 99, valueOf: ros };
  const evaluation = give.length + get.length + pgive.length + pget.length > 0 ? evaluateTrade(teams, trade, simOptions, rosterLimit) : null;
  const before = new Map<string, TeamOutlook>(
    evaluation ? evaluation.league.map((s) => [s.id, s.before]) : simulateRestOfSeason(teams, simOptions).map((o) => [o.id, o])
  );
  const after = new Map<string, TeamOutlook>(evaluation ? evaluation.league.map((s) => [s.id, s.after]) : before);
  {
    const base = { sleeperLeagueId: league.sleeper_league_id, season: Number(state.season), week };
    const odds = (o: TeamOutlook | undefined) => (o ? { playoffPct: Math.round(o.playoffPct * 10) / 10, titlePct: Math.round(o.champPct * 10) / 10, starterPoints: Math.round(o.starterPoints) } : null);
    await logPredictions(
      supabase,
      user.id,
      "web",
      evaluation
        ? [
            tradePrediction(base, {
              key: [trade.teamA, ...give, ...pgive, "for", trade.teamB, ...get, ...pget].join(","),
              label: `${teamName(myRoster.roster_id)} sends ${[...give.map(label), ...pgive].join(", ") || "nothing"}; gets ${[...get.map(label), ...pget].join(", ") || "nothing"}`,
              details: {
                you: { before: odds(before.get(trade.teamA)), after: odds(after.get(trade.teamA)) },
                partner: { before: odds(before.get(trade.teamB)), after: odds(after.get(trade.teamB)) },
              },
            }),
          ]
        : outlookPredictions(base, [...before.values()], (rid) => names[Number(rid)]?.name)
    );
  }

  // A pick is worth the expected value of its original team's draft slot.
  const pickValueOf = (id: string, odds = before) => {
    const [round, from] = id.split("-").map(Number);
    const o = odds.get(String(from));
    return o ? expectedPickValue(o.slotOdds, round, keepers) : 0;
  };
  const pickTotal = (ids: string[], odds = before) => ids.reduce((s, id) => s + pickValueOf(id, odds), 0);
  const myPickIds = myPicks.map((p) => p.id);
  const theirPickIds = theirPicks.map((p) => p.id);
  const pickSummary = {
    draftSeason,
    myBefore: pickTotal(myPickIds),
    myAfter: pickTotal([...myPickIds.filter((id) => !pgive.includes(id)), ...pget], after),
    theirBefore: pickTotal(theirPickIds),
    theirAfter: pickTotal([...theirPickIds.filter((id) => !pget.includes(id)), ...pgive], after),
    mySlot: [expectedSlot(before.get(trade.teamA)), expectedSlot(after.get(trade.teamA))] as [number, number],
    theirSlot: [expectedSlot(before.get(trade.teamB)), expectedSlot(after.get(trade.teamB))] as [number, number],
  };

  // Keepers: kept next year at the cost of the round he was drafted in this year
  // (undrafted players: the last round). Players kept this year can't be kept again.
  const keptThisYear = new Set(draftPicks.filter((p) => p.is_keeper).map((p) => p.player_id));
  const draftedRound = new Map(draftPicks.map((p) => [p.player_id, p.round]));
  const nextSeasonValue = makeNextSeasonValue(
    [...regularWeeks, ...playoffWeeks],
    (id) => info.get(id)?.position ?? "?",
    slots,
    rosters.length,
    makeAgeOf(birthDates, Number(sleeperLeague.season || state.season))
  );
  const bestKeeper = (team: LeagueTeam | undefined, odds: Map<string, TeamOutlook>) => {
    let best = { value: 0, id: null as string | null, round: 0 };
    const o = team && odds.get(team.id);
    if (!team || !o) return best;
    for (const p of team.players) {
      if (!canKeep(rules, draftedRound.get(p.id), keptThisYear.has(p.id))) continue;
      const round = keeperCostRound(draftedRound.get(p.id), nextSeasonValue(p.id), draftRounds, rules, keptThisYear.has(p.id));
      const value = keeperSurplus(nextSeasonValue(p.id), expectedPickValue(o.slotOdds, round, keepers));
      if (value > best.value) best = { value, id: p.id, round };
    }
    return best;
  };
  const traded = applyTrade(teams, trade, rosterLimit);
  const pickOwnerById = new Map([...pickOwner].map(([id, owner]) => [id, String(owner)]));
  const tradeCtx = buildTradeContext({
    teams,
    weeks: [...regularWeeks, ...playoffWeeks],
    slots,
    keepers,
    draftRounds,
    rules,
    keptThisYear,
    draftedRound,
    nextSeasonValue,
    keeperCostRound,
    outlooks: before,
    pickOwner: pickOwnerById,
  });
  const fullTrade: FullTrade = { ...trade, aPicks: pgive, bPicks: pget };
  const worth = evaluation ? tradeWorth(tradeCtx, fullTrade) : null;
  const counters = evaluation ? counterOffers(tradeCtx, fullTrade) : [];
  const itemLabel = (c: { item: string; kind: "player" | "pick" | "swap"; swapFor?: string }) =>
    c.kind === "swap" ? `${pickLabel(c.item)} for ${pickLabel(c.swapFor!)}` : c.kind === "pick" ? pickLabel(c.item) : label(c.item);
  const keeperSummary = {
    mine: [bestKeeper(teams.find((t) => t.id === trade.teamA), before), bestKeeper(traded.find((t) => t.id === trade.teamA), after)],
    theirs: [bestKeeper(teams.find((t) => t.id === trade.teamB), before), bestKeeper(traded.find((t) => t.id === trade.teamB), after)],
  };
  const keeperLabel = (k: { id: string | null; round: number }) => (k.id ? `${label(k.id)} (round ${k.round})` : "nobody worth it");

  const pickBox = (name: string, picks: { id: string }[], chosen: string[]) => (
    <ul className="mt-3 space-y-1 border-t border-white/10 pt-3 text-sm">
      {picks.map((p) => (
        <li key={p.id}>
          <label className="flex cursor-pointer items-center gap-2">
            <input type="checkbox" name={name} value={p.id} defaultChecked={chosen.includes(p.id)} />
            <span className="flex-1">{pickLabel(p.id)}</span>
            <span className="text-xs text-fg-subtle">{fmt(pickValueOf(p.id))}</span>
          </label>
        </li>
      ))}
    </ul>
  );
  const playerBox = (title: string, name: string, ids: string[], chosen: string[], picks: React.ReactNode) => (
    <fieldset className="rounded-xl border border-white/10 bg-white/5 p-4">
      <legend className="px-1 text-sm text-fg-muted">{title}</legend>
      <ul className="space-y-1 text-sm">
        {ids.map((id) => (
          <li key={id}>
            <label className="flex cursor-pointer items-center gap-2">
              <input type="checkbox" name={name} value={id} defaultChecked={chosen.includes(id)} />
              <span className="flex-1">
                <PlayerName id={id} name={label(id)} /> <span className="text-xs text-fg-subtle">{info.get(id)?.position ?? ""} {info.get(id)?.team ?? ""}</span>
                <InjuryTag injury={withLiveStatus(injuryReport.get(id), info.get(id)?.injuryStatus)} />
              </span>
              <span className="text-xs text-fg-subtle">{fmt(ros(id))}</span>
            </label>
          </li>
        ))}
      </ul>
      {picks}
    </fieldset>
  );

  const deadline = settings.trade_deadline;
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      {header}
      {picker("Your team", myRoster.roster_id, (id) => `${base}?team=${id}&with=${partner.roster_id}`)}
      {partnerPicker}

      {deadline && week > deadline && (
        <p className="mb-4 rounded-md bg-warn-500/15 px-3 py-2 text-sm text-warn-200">
          Your league&apos;s trade deadline (week {deadline}) has passed, so this is a what-if.
        </p>
      )}

      {evaluation && (
        <Result
          evaluation={evaluation}
          me={teamName(myRoster.roster_id)}
          them={teamName(partner.roster_id)}
          give={[...give.map(label), ...pgive.map(pickLabel)]}
          get={[...get.map(label), ...pget.map(pickLabel)]}
          picks={pickSummary}
          keepers={{
            mine: keeperSummary.mine.map((k) => k.value) as [number, number],
            theirs: keeperSummary.theirs.map((k) => k.value) as [number, number],
            myNames: keeperSummary.mine.map(keeperLabel) as [string, string],
            theirNames: keeperSummary.theirs.map(keeperLabel) as [string, string],
          }}
        />
      )}

      {give.length + get.length >= 2 && (
        <p className="-mt-3 mb-6 text-sm">
          <Link href={compareHref(league.id, [...give, ...get], myRoster.roster_id)} className="text-accent-300 hover:underline">
            Compare the players in this trade side by side
          </Link>
        </p>
      )}

      {evaluation && worth && (worth.a.dropped.length > 0 || worth.b.dropped.length > 0) && (
        <p className="-mt-3 mb-6 text-sm text-fg-muted">
          Roster spots: {worth.a.dropped.length > 0 && <>you&apos;d have to drop {worth.a.dropped.map(label).join(", ")}. </>}
          {worth.b.dropped.length > 0 && (
            <>
              {teamName(partner.roster_id)} would have to drop {worth.b.dropped.map(label).join(", ")}.
            </>
          )}{" "}
          The numbers above already count those drops.
        </p>
      )}

      {evaluation && worth && (
        <section className="mb-6 rounded-xl border border-white/10 bg-white/5 p-5 text-sm">
          <h2 className="font-medium">
            {counters.length === 0
              ? "This is a fair price."
              : counters[0].from === "a"
                ? `You're getting a bargain. A fair price would add one of these from you:`
                : `${teamName(partner.roster_id)} is getting a bargain. A fair price would add one of these from them:`}
          </h2>
          <p className="mt-1 text-fg-muted">
            Fair price = what a player would fetch from the contender who gains the most from him (his starter points the rest of this season,
            plus keeper value), with picks at this league&apos;s going rate from its real deadline deals. Price gap: {signed(worth.a.market)} for
            you.
          </p>
          <p className="mt-1 text-fg-muted">
            Worth to you {signed(worth.a.worth)}, to {teamName(partner.roster_id)} {signed(worth.b.worth)} (what it does for each team: starter
            points this season plus next year&apos;s picks and keeper; for a team out of the race this season&apos;s points count a quarter).
          </p>
          {counters.length > 0 && (
            <ul className="mt-3 space-y-2">
              {counters.map((c) => (
                <li key={c.item} className="flex flex-wrap items-center justify-between gap-2 rounded-md bg-black/20 px-3 py-2">
                  <span>
                    {c.kind === "swap" ? (c.from === "a" ? "You swap" : "They swap") : c.from === "a" ? "You add" : "They add"} <b>{itemLabel(c)}</b>
                    <span className="ml-2 text-xs text-fg-subtle">
                      price gap then {signed(c.worth.a.market)}; worth to you {signed(c.worth.a.worth)}, them {signed(c.worth.b.worth)}
                    </span>
                  </span>
                  <Link href={`${base}?${tradeQuery(c.trade)}`} className="text-accent-300 hover:underline">
                    Check this version
                  </Link>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}

      <form method="get" action={base} className="space-y-4">
        <input type="hidden" name="team" value={myRoster.roster_id} />
        <input type="hidden" name="with" value={partner.roster_id} />
        <div className="grid gap-4 sm:grid-cols-2">
          {playerBox("You give", "give", myIds, give, pickBox("pgive", myPicks, pgive))}
          {playerBox(`${teamName(partner.roster_id)} gives`, "get", theirIds, get, pickBox("pget", theirPicks, pget))}
        </div>
        <button className="rounded-md bg-accent-500 px-4 py-2 text-sm font-medium text-black hover:bg-accent-400">Evaluate trade</button>
      </form>

      <p className="mt-6 text-xs text-fg-subtle">
        Numbers next to players are projected points from week {week} through week {allNumbers[allNumbers.length - 1]} (Sleeper weekly
        projections in your league&apos;s scoring; Out, IR and suspended weeks count as 0). The calculator plays out the rest of the regular
        season on your real schedule and then the playoffs ({playoffTeams} teams, seeded by record then points, top seeds get byes), 3,000
        times with and without the trade. Every team starts its best projected lineup each week. If one side gets more players than it sends,
        it drops its lowest-projected players to fit the roster. Pick values are what a player taken in that round has scored above a
        replacement starter at his position the next season (2018-2025 drafts, half PPR), shifted for your league&apos;s {keepers} keeper
        {keepers === 1 ? "" : "s"} per team, and averaged over where that team is likely to pick, snake order, using your league rules
        (Prep &gt; League rules):{" "}
        {describeDraftOrder(rules).replace(/\.$/, "")}
        . Keeper value is a player&apos;s projected next-season points (running backs and receivers adjusted for age) above a replacement
        starter at his position minus the pick he&apos;d cost under your keeper rule, for the best keeper on each team. Numbers next to picks
        are their value. &quot;Going rate&quot;
        converts picks to this-season points at {DEFAULT_PICK_RATE} pick points per starter point, which is what deadline deals in your league
        (2025 and 2026, weeks 10 to 12) averaged.
      </p>
    </main>
  );
}

function Result({
  evaluation,
  me,
  them,
  give,
  get,
  picks,
  keepers,
}: {
  evaluation: ReturnType<typeof evaluateTrade>;
  me: string;
  them: string;
  give: string[];
  get: string[];
  picks: {
    draftSeason: number;
    myBefore: number;
    myAfter: number;
    theirBefore: number;
    theirAfter: number;
    mySlot: [number, number];
    theirSlot: [number, number];
  };
  keepers: { mine: [number, number]; theirs: [number, number]; myNames: [string, string]; theirNames: [string, string] };
}) {
  const row = (label: string, pick: (o: TeamOutlook) => number, unit: string) =>
    [evaluation.a, evaluation.b].map((side) => {
      const b = pick(side.before), a = pick(side.after);
      return { label, before: b, after: a, delta: a - b, unit };
    });
  const metrics = [
    row("Win the title", (o) => o.champPct, "%"),
    row("Make the playoffs", (o) => o.playoffPct, "%"),
    row("Starter points, rest of season", (o) => o.starterPoints, ""),
    row("Starter points, playoff weeks", (o) => o.playoffStarterPoints, ""),
    [
      { label: `Expected ${picks.draftSeason} draft slot`, before: picks.mySlot[0], after: picks.mySlot[1], delta: picks.mySlot[1] - picks.mySlot[0], unit: "", lowerIsBetter: true },
      { label: "", before: picks.theirSlot[0], after: picks.theirSlot[1], delta: picks.theirSlot[1] - picks.theirSlot[0], unit: "", lowerIsBetter: true },
    ],
    [
      { label: `${picks.draftSeason} draft pick value`, before: picks.myBefore, after: picks.myAfter, delta: picks.myAfter - picks.myBefore, unit: "" },
      { label: "", before: picks.theirBefore, after: picks.theirAfter, delta: picks.theirAfter - picks.theirBefore, unit: "" },
    ],
    [
      { label: "Best keeper value", before: keepers.mine[0], after: keepers.mine[1], delta: keepers.mine[1] - keepers.mine[0], unit: "" },
      { label: "", before: keepers.theirs[0], after: keepers.theirs[1], delta: keepers.theirs[1] - keepers.theirs[0], unit: "" },
    ],
  ];
  // One number per side: this season's starter points plus next year's picks and keeper at the league's going rate.
  const nowGain = metrics[2][0].delta;
  const futureGain = metrics[5][0].delta + metrics[6][0].delta;
  const overall = nowGain + futureGain / DEFAULT_PICK_RATE;
  const contender = evaluation.a.before.champPct >= 5;
  const myTitle = metrics[0][0];
  const verdict =
    Math.abs(myTitle.delta) < 0.5
      ? "barely changes your title odds"
      : myTitle.delta > 0
        ? `raises your title odds from ${fmt(myTitle.before)}% to ${fmt(myTitle.after)}%`
        : `lowers your title odds from ${fmt(myTitle.before)}% to ${fmt(myTitle.after)}%`;

  return (
    <section className="mb-6 rounded-xl border border-white/10 bg-white/5 p-5">
      <h2 className="text-lg font-medium">This trade {verdict}.</h2>
      <p className="mt-1 text-sm text-fg-muted">
        At your league&apos;s going rate for picks, you {overall >= 0 ? "gain" : "give up"} about <b>{fmt(Math.abs(overall))}</b> points of
        value overall ({signed(nowGain)} starter points this season, {signed(futureGain)} in {picks.draftSeason} picks and keeper value).{" "}
        {contender
          ? "You're in the title hunt, so this season's odds should count most."
          : "Your title odds are slim, so next year's picks should count most."}
      </p>
      <p className="mt-1 text-sm text-fg-muted">
        You give {give.join(", ") || "nothing"}. You get {get.join(", ") || "nothing"}.
      </p>
      <table className="mt-4 w-full text-sm">
        <thead className="text-xs text-fg-subtle">
          <tr>
            <th className="py-1 text-left font-normal"></th>
            <th className="py-1 text-right font-normal">{me}</th>
            <th className="py-1 text-right font-normal">{them}</th>
          </tr>
        </thead>
        <tbody>
          {metrics.map((m) => (
            <tr key={m[0].label} className="border-t border-white/10">
              <td className="py-2 text-fg-muted">{m[0].label}</td>
              {m.map((c, i) => (
                <td key={i} className="py-2 text-right">
                  {fmt(c.before)}
                  {c.unit} &rarr; {fmt(c.after)}
                  {c.unit}{" "}
                  <span
                    className={
                      ("lowerIsBetter" in c ? -c.delta : c.delta) > 0.05
                        ? "text-good-300"
                        : ("lowerIsBetter" in c ? -c.delta : c.delta) < -0.05
                          ? "text-bad-300"
                          : "text-fg-subtle"
                    }
                  >
                    ({signed(c.delta)})
                  </span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="mt-3 text-xs text-fg-subtle">
        Best keeper for {me}: {keepers.myNames[0]}
        {keepers.myNames[1] !== keepers.myNames[0] && ` → ${keepers.myNames[1]}`}. For {them}: {keepers.theirNames[0]}
        {keepers.theirNames[1] !== keepers.theirNames[0] && ` → ${keepers.theirNames[1]}`}. Lower draft slot numbers pick earlier.
      </p>
    </section>
  );
}
