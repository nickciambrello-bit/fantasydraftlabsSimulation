import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import KeeperHub from "../keeper-hub";
import { buildManagerNameLookup, fetchSleeperRosters, fetchSleeperUsers } from "@/lib/sleeper";

export default async function KeepersPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { source?: string };
}) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: league } = await supabase
    .from("leagues")
    .select("id, name, sleeper_league_id")
    .eq("id", params.id)
    .eq("user_id", user.id)
    .single();

  if (!league) notFound();

  const { data: settings } = await supabase
    .from("league_settings")
    .select("league_size, keeper_enabled, keeper_count, keeper_cost_rule, keeper_cost_adjustment")
    .eq("league_id", league.id)
    .single();

  // History for cost lookups (last drafted season) and manual quick-add.
  const { data: seasons } = await supabase
    .from("league_history_seasons")
    .select("id, season")
    .eq("league_id", league.id);

  const seasonIds = (seasons ?? []).map((s) => s.id);
  const seasonById = new Map((seasons ?? []).map((s) => [s.id, s.season]));

  const { data: allPicks } =
    seasonIds.length > 0
      ? await supabase
          .from("draft_picks")
          .select("round, sleeper_user_id, manager_name, player_name, player_position, history_season_id")
          .in("history_season_id", seasonIds)
      : { data: [] };

  let mostRecentSeasonId: string | null = null;
  let mostRecentSeason = "";
  for (const pick of allPicks ?? []) {
    const season = seasonById.get(pick.history_season_id) ?? "";
    if (season > mostRecentSeason) {
      mostRecentSeason = season;
      mostRecentSeasonId = pick.history_season_id;
    }
  }
  const lastDraftPicks = (allPicks ?? []).filter((p) => p.history_season_id === mostRecentSeasonId);

  // Manager list, built from ALL synced seasons so it's never empty even if
  // the most recent season is pre-draft.
  const managerMap = new Map<string, { key: string; name: string }>();
  for (const pick of allPicks ?? []) {
    const key = pick.sleeper_user_id ?? pick.manager_name;
    if (!managerMap.has(key)) managerMap.set(key, { key, name: pick.manager_name });
  }

  const { data: existingKeepers } = await supabase
    .from("keepers")
    .select("id, sleeper_user_id, manager_name, player_name, player_position, round")
    .eq("league_id", league.id)
    .order("round", { ascending: true });

  // Every current team, even ones new to the league since the last synced draft.
  try {
    const [rosters, users] = await Promise.all([fetchSleeperRosters(league.sleeper_league_id), fetchSleeperUsers(league.sleeper_league_id)]);
    const names = buildManagerNameLookup(users, rosters);
    for (const roster of rosters) {
      const manager = names[roster.roster_id];
      const managerKey = manager?.sleeperUserId ?? `roster-${roster.roster_id}`;
      if (!managerMap.has(managerKey)) managerMap.set(managerKey, { key: managerKey, name: manager?.name ?? `Team ${roster.roster_id}` });
    }
  } catch {
    // Sleeper unavailable: teams from synced history still show.
  }

  const managers = Array.from(managerMap.values());

  return (
    <main className="mx-auto max-w-5xl px-4 py-10">
      <Link href={`/leagues/${league.id}/keepers`} className="text-sm text-fg-subtle hover:underline">
        &larr; Keeper rankings
      </Link>

      <h1 className="mb-1 mt-3 text-xl font-semibold">{league.name}: log keepers</h1>
      <p className="mb-3 text-sm text-fg-muted">
        Record each team&apos;s keeper once it&apos;s announced, so the mock draft and draft plan take those players out of the pool.
      </p>

      {settings?.keeper_enabled ? (
        <p className="mb-1 text-sm text-fg-muted">
          Your league's rule: {settings.keeper_count} keeper
          {settings.keeper_count === 1 ? "" : "s"} per team,{" "}
          {settings.keeper_cost_rule === "same_round" &&
            "costing the same round as last year's draft slot."}
          {settings.keeper_cost_rule === "round_minus_n" &&
            `costing last year's round minus ${settings.keeper_cost_adjustment}.`}
          {settings.keeper_cost_rule === "flat_round" &&
            `always costing round ${settings.keeper_cost_adjustment}.`}
          {settings.keeper_cost_rule === "auction_value" && "based on auction value."}
          {settings.keeper_cost_rule === "other" && "a custom rule."}
        </p>
      ) : (
        <p className="mb-1 text-sm text-fg-muted">
          This league isn't marked as using keepers — you can still add some
          below if that's changed, or double check on the league settings page.
        </p>
      )}
      {mostRecentSeason && (
        <p className="mb-6 text-xs text-fg-subtle">
          Synced draft history goes back to {mostRecentSeason}.
        </p>
      )}

      <KeeperHub
        leagueId={league.id}
        managers={managers}
        candidatesByManagerKey={{}}
        recentPicks={lastDraftPicks}
        existingKeepers={existingKeepers ?? []}
      />
    </main>
  );
}
