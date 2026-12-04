import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { fetchSleeperLeague, fetchSleeperDrafts, deriveScoringType, summarizeRosterPositions } from "@/lib/sleeper";
import RulesForm from "./rules-form";
import { resolveRules, rulesFromSettingsRow } from "@/lib/leagueRules";

// League rules: what Sleeper already knows (size, scoring, roster, draft
// type), plus the rules it doesn't (keepers, next year's draft order,
// playoff seeding), which every tool reads through lib/leagueRules.
export default async function LeagueSettingsPage({ params }: { params: { id: string } }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: league } = await supabase
    .from("leagues")
    .select("id, sleeper_league_id, name, season")
    .eq("id", params.id)
    .eq("user_id", user.id)
    .single();
  if (!league) notFound();

  const [sleeperLeague, drafts, { data: existingSettings }] = await Promise.all([
    fetchSleeperLeague(league.sleeper_league_id),
    fetchSleeperDrafts(league.sleeper_league_id),
    supabase.from("league_settings").select("*").eq("league_id", league.id).maybeSingle(),
  ]);
  const latestDraft = drafts[0];
  const scoringType = deriveScoringType(sleeperLeague.scoring_settings);
  const rosterCounts = summarizeRosterPositions(sleeperLeague.roster_positions);
  const rosterEntries = Object.entries(rosterCounts).filter(([pos]) => pos !== "BN");
  const benchCount = rosterCounts["BN"] ?? 0;
  const sleeperKeepers = sleeperLeague.settings?.max_keepers ?? 0;
  const rules = resolveRules(rulesFromSettingsRow(existingSettings), league.sleeper_league_id);
  const keepersEnabled = existingSettings ? Boolean(existingSettings.keeper_enabled) : (rules.keeperCount ?? sleeperKeepers) > 0;

  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <Link href={`/leagues/${league.id}`} className="text-sm text-fg-subtle hover:underline">
        &larr; Prep
      </Link>
      <p className="eyebrow mt-3">League rules</p>
      <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight">{league.name}</h1>
      <p className="mb-6 mt-2 text-sm text-fg-subtle">
        Every tool uses these rules. Most come straight from Sleeper. Switch on any house rules Sleeper doesn&apos;t know about.
        {!existingSettings?.confirmed && " These are suggested defaults until you save."}
      </p>

      <section className="rounded-xl border border-white/10 bg-white/5 p-6">
        <h2 className="mb-3 text-xs font-medium uppercase tracking-wide text-fg-subtle">From Sleeper</h2>
        <dl className="mb-6 space-y-3 text-sm">
          <Row label="League size" value={`${sleeperLeague.total_rosters} teams`} />
          <Row label="Scoring" value={scoringType} />
          <Row
            label="Draft type"
            value={`${latestDraft?.type ?? "Unknown"}${latestDraft?.settings?.rounds ? ` · ${latestDraft.settings.rounds} rounds` : ""}`}
          />
          <Row label="Playoff teams" value={String(sleeperLeague.settings?.playoff_teams ?? "?")} />
          <Row label="Game vs league median" value={sleeperLeague.settings?.league_average_match === 1 ? "Yes, every week" : "No"} />
          <Row label="Divisions" value={sleeperLeague.settings?.divisions ? String(sleeperLeague.settings.divisions) : "None"} />
          <Row label="Keepers per team" value={sleeperKeepers ? String(sleeperKeepers) : "None"} />
          <div>
            <dt className="mb-2 text-fg-muted">Roster</dt>
            <dd className="flex flex-wrap gap-2">
              {rosterEntries.map(([pos, count]) => (
                <span key={pos} className="rounded-md bg-black/30 px-2 py-1 text-xs">
                  {count}x {pos}
                </span>
              ))}
              <span className="rounded-md bg-black/30 px-2 py-1 text-xs">{benchCount}x Bench</span>
            </dd>
          </div>
        </dl>

        <h2 className="mb-3 text-xs font-medium uppercase tracking-wide text-fg-subtle">House rules</h2>
        <RulesForm
          leagueId={league.id}
          initial={rules}
          keepersEnabled={keepersEnabled}
          sleeper={{ keepers: sleeperKeepers, divisions: Number(sleeperLeague.settings?.divisions ?? 0), playoffTeams: Number(sleeperLeague.settings?.playoff_teams ?? 0) }}
          base={{
            scoring_type: scoringType,
            scoring_settings: sleeperLeague.scoring_settings,
            roster_positions: sleeperLeague.roster_positions,
            league_size: sleeperLeague.total_rosters,
            draft_type: latestDraft?.type ?? null,
          }}
          medianGame={sleeperLeague.settings?.league_average_match === 1}
        />
      </section>
    </main>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex justify-between">
      <dt className="text-fg-muted">{label}</dt>
      <dd className="capitalize">{value}</dd>
    </div>
  );
}
