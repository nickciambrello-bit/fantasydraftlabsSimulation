import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import KeeperHub from "./keeper-hub";
import { simulateRestOfSeason } from "@fantasy-labs/engine";
import { buildKeeperRankings, loadSeasonModel } from "@/lib/seasonModel";
import { fetchTradedPicks } from "@/lib/sleeperSeason";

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

  // Value candidates — only computed if we have both rankings and settings.
  let candidatesByManagerKey: Record<
    string,
    { playerName: string; position: string | null; costRound: number; valueRound: number; surplus: number }[]
  > = {};

  // Value candidates from the simulation engine and the league's real rules
  // (same model as Keeper Rankings and the trade calculator).
  try {
    const [model, tradedPicks] = await Promise.all([
      loadSeasonModel(league.sleeper_league_id, `${league.id}|keepers`),
      fetchTradedPicks(league.sleeper_league_id),
    ]);
    const n = model.rosters.length;
    const outlooks = model.inSeason ? simulateRestOfSeason(model.teams, model.simOptions) : null;
    const uniform = Array.from({ length: n }, () => 1 / n);
    const oddsFor = (rosterId: number) => outlooks?.find((o) => o.id === String(rosterId))?.slotOdds ?? uniform;
    const pickOwner = new Map<string, number>();
    for (const t of tradedPicks) if (Number(t.season) === model.draftSeason) pickOwner.set(`${t.round}-${t.roster_id}`, t.owner_id);
    const rankings = buildKeeperRankings(model, oddsFor, (rosterId, round) => (pickOwner.get(`${round}-${rosterId}`) ?? rosterId) === rosterId);

    for (const roster of model.rosters) {
      const manager = model.names[roster.roster_id];
      const managerKey = manager?.sleeperUserId ?? `roster-${roster.roster_id}`;
      candidatesByManagerKey[managerKey] = (rankings.get(roster.roster_id) ?? []).slice(0, 5).map((item) => ({
        playerName: item.name,
        position: item.position,
        costRound: item.costRound,
        valueRound: item.valueRound,
        surplus: Math.round(item.surplus),
      }));
      // Also make sure this manager appears in the list even if they weren't
      // in the draft-history-derived managerMap (e.g. new to the league).
      if (!managerMap.has(managerKey)) {
        managerMap.set(managerKey, { key: managerKey, name: manager?.name ?? `Team ${roster.roster_id}` });
      }
    }
  } catch {
    // Sleeper unavailable: the page still works for logging keepers by hand.
  }

  const managers = Array.from(managerMap.values());

  return (
    <main className="mx-auto max-w-5xl px-4 py-10">
      <Link href={`/leagues/${league.id}`} className="text-sm text-white/50 hover:underline">
        &larr; Back to league
      </Link>

      <h1 className="mb-1 mt-3 text-xl font-semibold">{league.name} — Keepers</h1>

      {settings?.keeper_enabled ? (
        <p className="mb-1 text-sm text-white/60">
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
        <p className="mb-1 text-sm text-white/60">
          This league isn't marked as using keepers — you can still add some
          below if that's changed, or double check on the league settings page.
        </p>
      )}
      {mostRecentSeason && (
        <p className="mb-6 text-xs text-white/40">
          Synced draft history goes back to {mostRecentSeason}. Value candidates use this season&apos;s Sleeper draft.
        </p>
      )}

      <Link
        href={`/leagues/${league.id}/keepers/value`}
        className="mb-6 block rounded-lg border border-emerald-400/40 bg-emerald-500/5 p-4 text-sm hover:bg-emerald-500/10"
      >
        <b>Keeper Rankings</b>
        <span className="block text-white/60">
          Every team&apos;s top 5 keeper options with value bands, cost slots and reasons, from the simulation engine.
        </span>
      </Link>

      <KeeperHub
        leagueId={league.id}
        managers={managers}
        candidatesByManagerKey={candidatesByManagerKey}
        recentPicks={lastDraftPicks}
        existingKeepers={existingKeepers ?? []}
      />
    </main>
  );
}
