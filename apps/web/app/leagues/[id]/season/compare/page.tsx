import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { buildManagerNameLookup, fetchSleeperLeague, fetchSleeperRosters, fetchSleeperUsers } from "@/lib/sleeper";
import { currentWeek, fetchNflState } from "@/lib/sleeperSeason";
import { parseIds, rosLastWeek } from "@/lib/compare";
import { loadCandidates, loadComparison, type LeagueContext } from "@/lib/compareServer";
import CompareView from "./compare-view";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Compare players: pick any players (yours, free agents, other teams') and see
// them side by side. ?ids= lists the players, ?team= is your roster.
export default async function ComparePage({ params, searchParams }: { params: { id: string }; searchParams: { ids?: string; team?: string } }) {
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
  let myRosterId = Number(searchParams.team) || null;
  if (!myRosterId && league.sleeper_username) {
    const me = users.find((u) => u.display_name?.toLowerCase() === league.sleeper_username!.toLowerCase());
    myRosterId = rosters.find((r) => me && r.owner_id === me.user_id)?.roster_id ?? null;
  }
  const week = currentWeek(state);
  const ctx: LeagueContext = {
    season: Number(state.season),
    week,
    lastWeek: rosLastWeek(sleeperLeague.settings, week),
    scoring: sleeperLeague.scoring_settings ?? {},
    rosters,
    names,
    myRosterId,
  };
  const ids = parseIds(searchParams.ids);
  const [players, candidates] = await Promise.all([loadComparison(ids, ctx), loadCandidates(ctx)]);

  return (
    <main className="mx-auto max-w-5xl px-4 py-10">
      <h1 className="text-xl font-semibold">Compare players</h1>
      <p className="mt-1 text-sm text-fg-muted">
        Put anyone side by side: your players, free agents, or someone on another team you might trade for. Switch stats on and off, and look at the
        whole season or just the last few games. The best number in each row is marked.
      </p>
      <CompareView
        leagueId={league.id}
        team={myRosterId}
        week={week}
        lastWeek={ctx.lastWeek}
        players={players}
        candidates={candidates}
        teams={rosters.map((r) => ({ rosterId: r.roster_id, name: names[r.roster_id]?.name ?? `Team ${r.roster_id}` }))}
      />
    </main>
  );
}
