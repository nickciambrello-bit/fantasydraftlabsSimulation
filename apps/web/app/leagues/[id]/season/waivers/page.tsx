import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { buildFaabModel, rankPickups, SLOT_ELIGIBILITY, type FaabClaim, type WeekRoster } from "@fantasy-labs/engine";
import { createClient } from "@/lib/supabase/server";
import {
  buildManagerNameLookup,
  fetchLeagueSeasonChain,
  fetchSleeperLeague,
  fetchSleeperRosters,
  fetchSleeperUsers,
} from "@/lib/sleeper";
import {
  fetchNflState,
  fetchTransactions,
  fetchWeekProjections,
  projectedPoints,
  WILL_NOT_PLAY,
  type WeekProjection,
} from "@/lib/sleeperSeason";

export const dynamic = "force-dynamic";

const fmt = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const MAX_WEEKS = 6;
const CANDIDATES = 40;

export default async function WaiversPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { team?: string };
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
  const names = buildManagerNameLookup(users, rosters);
  const settings = sleeperLeague.settings ?? {};
  const slots = sleeperLeague.roster_positions ?? [];
  const scoring = sleeperLeague.scoring_settings ?? {};
  const week = state.display_week || state.week;

  let myRosterId = Number(searchParams.team) || null;
  if (!myRosterId && league.sleeper_username) {
    const me = users.find((u) => u.display_name?.toLowerCase() === league.sleeper_username!.toLowerCase());
    myRosterId = rosters.find((r) => me && r.owner_id === me.user_id)?.roster_id ?? null;
  }
  const base = `/leagues/${league.id}/season/waivers`;
  const teamPicker = (
    <div className="mb-6 flex flex-wrap gap-2 text-xs">
      {rosters.map((r) => (
        <Link
          key={r.roster_id}
          href={`${base}?team=${r.roster_id}`}
          className={`rounded-md px-2 py-1 ${r.roster_id === myRosterId ? "bg-emerald-500/20 text-emerald-200" : "bg-white/5 text-white/60 hover:text-white"}`}
        >
          {names[r.roster_id]?.name ?? `Team ${r.roster_id}`}
        </Link>
      ))}
    </div>
  );
  const header = (
    <>
      <Link href={`/leagues/${league.id}/season`} className="text-sm text-white/50 hover:underline">
        &larr; Season tools
      </Link>
      <h1 className="mb-4 mt-3 text-xl font-semibold">Waivers and FAAB: week {week}</h1>
    </>
  );
  const myRoster = rosters.find((r) => r.roster_id === myRosterId);
  if (!myRoster) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10">
        {header}
        <p className="mb-3 text-sm text-white/70">Which team is yours?</p>
        {teamPicker}
      </main>
    );
  }

  // Remaining weeks through the last playoff week (capped so the page stays fast).
  const playoffStart = settings.playoff_week_start || 15;
  const playoffRounds = Math.ceil(Math.log2(Math.max(2, settings.playoff_teams || 6)));
  const lastWeek = Math.min(playoffStart + playoffRounds - 1, week + MAX_WEEKS - 1);
  const weekNumbers = Array.from({ length: Math.max(1, lastWeek - week + 1) }, (_, i) => week + i);

  const isFaab = settings.waiver_type === 2;
  const [weeklyProjections, claims] = await Promise.all([
    Promise.all(weekNumbers.map((w) => fetchWeekProjections(state.season, w))),
    isFaab ? loadClaims(league.sleeper_league_id, week, settings.waiver_budget || 100) : Promise.resolve([] as FaabClaim[]),
  ]);

  const info = new Map<string, WeekProjection>();
  for (const map of weeklyProjections) for (const [id, p] of map) if (!info.has(id)) info.set(id, p);
  const weeks: WeekRoster[] = weeklyProjections.map((map, i) => ({
    week: weekNumbers[i],
    projections: new Map(
      [...map.values()].map((p) => [
        p.playerId,
        p.injuryStatus && WILL_NOT_PLAY.has(p.injuryStatus) ? 0 : projectedPoints(p.stats, scoring, p.position),
      ])
    ),
  }));

  const rostered = new Set(rosters.flatMap((r) => r.players ?? []));
  const reserve = new Set([...(myRoster.reserve ?? []), ...(myRoster.taxi ?? [])]);
  const myPlayers = (myRoster.players ?? [])
    .filter((id) => !reserve.has(id))
    .map((id) => ({ id, position: info.get(id)?.position ?? "?" }));
  const benchSpots = slots.filter((s) => s !== "IR" && s !== "TAXI").length;
  const rosterFull = myPlayers.length >= benchSpots;

  const startable = new Set(slots.flatMap((s) => (s === "K" || s === "DEF" ? [s] : SLOT_ELIGIBILITY[s] ?? [])));
  const total = (id: string) => weeks.reduce((s, w) => s + (w.projections.get(id) ?? 0), 0);
  const freeAgents = [...info.values()]
    .filter((p) => !rostered.has(p.playerId) && startable.has(p.position))
    .sort((a, b) => total(b.playerId) - total(a.playerId))
    .slice(0, CANDIDATES)
    .map((p) => ({ id: p.playerId, position: p.position }));

  const pickups = rankPickups(myPlayers, freeAgents, weeks, slots, { rosterFull, limit: 15 });

  const budget = settings.waiver_budget || 100;
  const myLeft = budget - (myRoster.settings.waiver_budget_used ?? 0);
  const othersLeft = rosters
    .filter((r) => r.roster_id !== myRoster.roster_id)
    .map((r) => budget - (r.settings.waiver_budget_used ?? 0));
  const richest = othersLeft.length ? Math.max(...othersLeft) : 0;
  const model = buildFaabModel(claims);
  const dollars = (share: number) => Math.min(myLeft, Math.round(share * budget));
  const label = (id: string) => {
    const p = info.get(id);
    return p ? `${p.name}` : id;
  };

  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      {header}
      {teamPicker}

      <section className="mb-6 rounded-xl border border-white/10 bg-white/5 p-5 text-sm text-white/70">
        <p>
          Ranked by how many projected points each player adds to your <b>starting lineup</b> from week {weekNumbers[0]} through week{" "}
          {weekNumbers[weekNumbers.length - 1]}, after the drop that costs you least.
        </p>
        {isFaab ? (
          <p className="mt-2">
            FAAB left: <b>${myLeft}</b> of ${budget}. Most any other team has left: ${richest}
            {myLeft > richest && " (you can outbid everyone)"}.
            {model.claimCount > 0 && ` Bid ranges come from ${model.claimCount} winning claims in your league.`}
          </p>
        ) : (
          <p className="mt-2">This league doesn&apos;t use FAAB, so there are no bid ranges.</p>
        )}
      </section>

      {pickups.length === 0 ? (
        <p className="text-sm text-white/70">No free agent would improve your lineup over the rest of the season.</p>
      ) : (
        <ol className="space-y-3">
          {pickups.map((p, i) => {
            const info2 = info.get(p.player.id);
            const range = isFaab ? model.range(week, i + 1) : null;
            return (
              <li key={p.player.id} className="rounded-lg border border-white/10 bg-white/5 p-4">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium">
                    {i + 1}. {label(p.player.id)}{" "}
                    <span className="text-xs text-white/50">
                      {info2?.position} {info2?.team ?? ""}
                    </span>
                    {info2?.injuryStatus && <span className="ml-2 text-xs text-amber-300">{info2.injuryStatus}</span>}
                  </span>
                  <span className="text-emerald-300">+{fmt(p.netPoints)} pts</span>
                </div>
                <p className="mt-1 text-sm text-white/60">
                  Starts for you in {p.weeksStarting} of {weekNumbers.length} weeks
                  {p.drop ? `. Drop ${label(p.drop.player.id)} (costs ${fmt(p.drop.pointsLost)} pts)` : ""}.
                </p>
                {range && myLeft > 0 && (
                  <p className="mt-1 text-sm text-white/80">
                    Bid ${dollars(range.low)} to ${dollars(range.high)} (typical ${dollars(range.typical)})
                    <span className="text-white/40"> · from {range.sample} past {range.basis}</span>
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      )}

      <p className="mt-6 text-xs text-white/40">
        Projections: Sleeper, week by week, rescored with your league&apos;s settings. Players listed Out, IR or suspended count as 0 that
        week. Bid ranges are the middle half of winning bids in your league for a claim of that rank (the week&apos;s top target, the next two,
        or the rest), capped at what you have left.
      </p>
    </main>
  );
}

// Completed FAAB claims from this season and up to two before it.
async function loadClaims(leagueId: string, currentWeek: number, currentBudget: number): Promise<FaabClaim[]> {
  const chain = await fetchLeagueSeasonChain(leagueId, 3).catch(() => []);
  const claims: FaabClaim[] = [];
  await Promise.all(
    chain.map(async (season, index) => {
      const past = index > 0;
      const budget = past
        ? ((await fetchSleeperLeague(season.league_id).catch(() => null))?.settings?.waiver_budget ?? currentBudget)
        : currentBudget;
      const lastWeek = past ? 18 : currentWeek;
      const weeks = await Promise.all(
        Array.from({ length: lastWeek }, (_, i) => fetchTransactions(season.league_id, i + 1, past))
      );
      weeks.forEach((txs, i) => {
        for (const t of txs) {
          if (t.type !== "waiver" || t.status !== "complete" || !t.adds) continue;
          claims.push({ season: season.season, week: i + 1, bid: t.settings?.waiver_bid ?? 0, budget });
        }
      });
    })
  );
  return claims;
}
