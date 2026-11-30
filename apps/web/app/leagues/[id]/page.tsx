import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import {
  fetchSleeperLeague,
  fetchSleeperDrafts,
  deriveScoringType,
  summarizeRosterPositions,
} from "@/lib/sleeper";
import KeeperForm from "./keeper-form";

export default async function LeagueDetailPage({
  params,
}: {
  params: { id: string };
}) {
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

  // Pull live settings from Sleeper.
  const sleeperLeague = await fetchSleeperLeague(league.sleeper_league_id);
  const drafts = await fetchSleeperDrafts(league.sleeper_league_id);
  const latestDraft = drafts[0];

  const scoringType = deriveScoringType(sleeperLeague.scoring_settings);
  const rosterCounts = summarizeRosterPositions(sleeperLeague.roster_positions);

  const { data: existingSettings } = await supabase
    .from("league_settings")
    .select("*")
    .eq("league_id", league.id)
    .single();

  // Status for every step in the flow, so this page can act as the actual
  // hub instead of a flat list of links with no sense of progress.
  const { count: historySeasonsCount } = await supabase
    .from("league_history_seasons")
    .select("id", { count: "exact", head: true })
    .eq("league_id", league.id);

  const { count: rankingSourcesCount } = await supabase
    .from("ranking_sources")
    .select("id", { count: "exact", head: true })
    .eq("user_id", user.id);

  const { count: keepersCount } = await supabase
    .from("keepers")
    .select("id", { count: "exact", head: true })
    .eq("league_id", league.id);

  const { count: draftPlansCount } = await supabase
    .from("draft_plans")
    .select("id", { count: "exact", head: true })
    .eq("league_id", league.id);

  const rosterEntries = Object.entries(rosterCounts).filter(
    ([pos]) => pos !== "BN"
  );
  const benchCount = rosterCounts["BN"] ?? 0;

  const settingsConfirmed = Boolean(existingSettings?.confirmed);
  // Keeper league if the saved rule says so, or Sleeper's own settings allow keepers.
  const keeperLeague = Boolean(existingSettings?.keeper_enabled) || (sleeperLeague.settings?.max_keepers ?? 0) > 0;
  const historyDone = (historySeasonsCount ?? 0) > 0;
  const rankingsDone = (rankingSourcesCount ?? 0) > 0;
  const keepersDone = (keepersCount ?? 0) > 0;
  const plansDone = (draftPlansCount ?? 0) > 0;

  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <div className="mb-8">
        <p className="eyebrow">Draft hub</p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight sm:text-4xl">{league.name}</h1>
        <div className="mt-3 flex flex-wrap gap-2 text-xs text-white/60">
          {[
            `Season ${league.season}`,
            `${sleeperLeague.total_rosters} teams`,
            scoringType,
            latestDraft?.type ? `${latestDraft.type[0].toUpperCase()}${latestDraft.type.slice(1)} draft` : null,
            keeperLeague ? "Keeper league" : null,
          ]
            .filter(Boolean)
            .map((chip) => (
              <span key={chip} className="rounded-full border border-white/10 bg-white/[0.04] px-2.5 py-1">
                {chip}
              </span>
            ))}
        </div>
      </div>

      <div className="mb-10 grid gap-3 sm:grid-cols-3">
        {[
          { title: "Mock draft", body: "Your exact draft, with a pick recommendation every pick.", href: `/leagues/${league.id}/mock-draft` },
          { title: "Draft plan", body: "Pick-by-pick plan from hundreds of simulated drafts.", href: `/leagues/${league.id}/simulate` },
          ...(keeperLeague ? [{ title: "Keeper rankings", body: "Every team's best keeper, priced against its pick.", href: `/leagues/${league.id}/keepers/value` }] : [
            { title: "Season tools", body: "Start/sit, waivers + FAAB and trades.", href: `/leagues/${league.id}/season` },
          ]),
        ].map((q) => (
          <Link key={q.title} href={q.href} className="group rounded-xl border border-emerald-400/40 bg-white/5 p-4">
            <p className="font-display font-semibold">
              {q.title} <span className="text-emerald-300 transition group-hover:translate-x-0.5">&rarr;</span>
            </p>
            <p className="mt-1 text-xs text-white/55">{q.body}</p>
          </Link>
        ))}
      </div>

      <p className="mb-3 text-sm font-medium text-white/45">Set up and tools</p>

      {/* Step 1: Settings + keeper rule */}
      <section className="mb-4 rounded-xl border border-white/10 bg-white/5 p-6">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="flex items-center gap-3 font-display text-base font-semibold">
            <StepNumber n={1} done={settingsConfirmed} />
            League settings
          </h2>
          <StepBadge done={settingsConfirmed} doneLabel="Confirmed" pendingLabel="Review below" />
        </div>

        <dl className="mb-4 space-y-3 text-sm">
          <div className="flex justify-between">
            <dt className="text-white/60">League size</dt>
            <dd>{sleeperLeague.total_rosters} teams</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-white/60">Scoring</dt>
            <dd>{scoringType}</dd>
          </div>
          <div className="flex justify-between">
            <dt className="text-white/60">Draft type</dt>
            <dd className="capitalize">
              {latestDraft?.type ?? "Unknown"}
              {latestDraft?.settings?.rounds ? ` · ${latestDraft.settings.rounds} rounds` : ""}
            </dd>
          </div>
          <div>
            <dt className="mb-2 text-white/60">Roster</dt>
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

        <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-white/40">
          Keeper rule
        </h3>
        <KeeperForm
          leagueId={league.id}
          scoringType={scoringType}
          scoringSettings={sleeperLeague.scoring_settings}
          rosterPositions={sleeperLeague.roster_positions}
          leagueSize={sleeperLeague.total_rosters}
          draftType={latestDraft?.type ?? null}
          existing={existingSettings ?? null}
        />
      </section>

      {/* Step 2: History */}
      <StepCard
        step={2}
        title="League history"
        done={historyDone}
        doneLabel={`${historySeasonsCount} season${historySeasonsCount === 1 ? "" : "s"} synced`}
        pendingLabel="Not synced yet"
        description="Pulls and normalizes your league's real draft tendencies — the foundation everything else builds on."
        href={`/leagues/${league.id}/history`}
        cta="View history"
      />

      {/* Step 3: Rankings */}
      <StepCard
        step={3}
        title="Rankings"
        done={rankingsDone}
        doneLabel={`${rankingSourcesCount} source${rankingSourcesCount === 1 ? "" : "s"} available`}
        pendingLabel="None uploaded yet"
        description="Shared across all your leagues — upload once, use everywhere."
        href="/rankings"
        cta="Manage rankings"
      />

      {/* Step 4: Keepers — only if this league uses them */}
      {keeperLeague && (
        <StepCard
          step={4}
          title="Keepers"
          done={keepersDone}
          doneLabel={`${keepersCount} keeper${keepersCount === 1 ? "" : "s"} set`}
          pendingLabel="Not set yet"
          description="Keeper Rankings for every team, plus log this league's keepers."
          href={`/leagues/${league.id}/keepers`}
          cta="Manage keepers"
        />
      )}

      {/* Step 5: Simulate & Draft Plan */}
      <StepCard
        step={keeperLeague ? 5 : 4}
        title="Simulation & Draft Plan"
        done={plansDone}
        doneLabel={`${draftPlansCount} plan${draftPlansCount === 1 ? "" : "s"} saved`}
        pendingLabel="No plan yet"
        description="Hundreds of simulated drafts in your league's exact setup, turned into a pick-by-pick plan with targets and pivots."
        href={`/leagues/${league.id}/simulate`}
        cta="Build draft plan"
        extraLink={{ href: `/leagues/${league.id}/draft-plans`, label: "View saved plans" }}
      />

      {/* Step 6: Mock Draft */}
      <StepCard
        step={keeperLeague ? 6 : 5}
        title="Mock draft"
        done={false}
        doneLabel=""
        pendingLabel="Practice anytime"
        description="Your league's exact draft (keepers, traded picks, Royal Rumble order) with a pick recommendation on every pick."
        href={`/leagues/${league.id}/mock-draft`}
        cta="Start mock draft"
      />

      <StepCard
        step={keeperLeague ? 7 : 6}
        title="Live draft room"
        done={false}
        doneLabel=""
        pendingLabel="Use on draft day"
        description="Track your real draft pick by pick, and compare candidate picks before you commit."
        href={`/leagues/${league.id}/live-draft`}
        cta="Open live draft room"
      />

      <StepCard
        step={keeperLeague ? 8 : 7}
        title="Strategy lab"
        done={false}
        doneLabel=""
        pendingLabel="Compare whole strategies"
        description="Simulate entire draft strategies (Hero RB, Zero RB, and more) end to end and compare the resulting rosters."
        href={`/leagues/${league.id}/strategy-lab`}
        cta="Open strategy lab"
      />

      <StepCard
        step={keeperLeague ? 9 : 8}
        title="League lab"
        done={false}
        doneLabel=""
        pendingLabel="Stress-test your plan"
        description="Adjust your league's behavior (RB/QB aggression, tendency strength) and see how sensitive your draft plan is."
        href={`/leagues/${league.id}/league-lab`}
        cta="Open league lab"
      />

      {/* Utility, not part of the main flow */}
      <div className="mt-6 text-center">
        <Link
          href={`/leagues/${league.id}/draft-board`}
          className="text-sm text-white/40 hover:text-white/70 hover:underline"
        >
          View live draft board (utility) &rarr;
        </Link>
      </div>
    </main>
  );
}

function StepBadge({
  done,
  doneLabel,
  pendingLabel,
}: {
  done: boolean;
  doneLabel: string;
  pendingLabel: string;
}) {
  return (
    <span
      className={`rounded-full px-3 py-1 text-xs font-medium ${
        done ? "bg-emerald-500/20 text-emerald-300" : "bg-white/10 text-white/50"
      }`}
    >
      {done ? doneLabel : pendingLabel}
    </span>
  );
}

function StepNumber({ n, done }: { n: number; done: boolean }) {
  return (
    <span
      className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-bold ${
        done ? "bg-gradient-to-br from-emerald-400 to-cyan-400 text-black" : "border border-white/15 text-white/60"
      }`}
    >
      {done ? "✓" : n}
    </span>
  );
}

function StepCard({
  step,
  title,
  done,
  doneLabel,
  pendingLabel,
  description,
  href,
  cta,
  extraLink,
}: {
  step: number;
  title: string;
  done: boolean;
  doneLabel: string;
  pendingLabel: string;
  description: string;
  href: string;
  cta: string;
  extraLink?: { href: string; label: string };
}) {
  return (
    <section className="mb-4 rounded-xl border border-white/10 bg-white/5 p-6">
      <div className="mb-2 flex items-center justify-between gap-3">
        <h2 className="flex items-center gap-3 font-display text-base font-semibold">
          <StepNumber n={step} done={done} />
          {title}
        </h2>
        <StepBadge done={done} doneLabel={doneLabel} pendingLabel={pendingLabel} />
      </div>
      <p className="mb-4 pl-10 text-sm text-white/55">{description}</p>
      <div className="flex flex-wrap gap-3 pl-10">
        <Link href={href} className="btn-primary">
          {cta} &rarr;
        </Link>
        {extraLink && (
          <Link href={extraLink.href} className="btn-secondary">
            {extraLink.label} &rarr;
          </Link>
        )}
      </div>
    </section>
  );
}
