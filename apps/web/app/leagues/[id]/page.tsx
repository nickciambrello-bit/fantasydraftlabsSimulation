import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { fetchSleeperLeague, fetchSleeperDrafts, deriveScoringType } from "@/lib/sleeper";

// Draft > Prep, the league's home page. Every Draft tool has its own tab
// (lib/leagueNav.ts); Prep shows what's set up so far: league rules,
// keepers, rankings and league history.
export default async function LeaguePrepPage({ params }: { params: { id: string } }) {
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

  const [sleeperLeague, drafts, settingsRes, historyRes, rankingsRes, keepersRes, plansRes] = await Promise.all([
    fetchSleeperLeague(league.sleeper_league_id),
    fetchSleeperDrafts(league.sleeper_league_id),
    supabase.from("league_settings").select("confirmed, keeper_enabled").eq("league_id", league.id).maybeSingle(),
    supabase.from("league_history_seasons").select("id", { count: "exact", head: true }).eq("league_id", league.id),
    supabase.from("ranking_sources").select("id", { count: "exact", head: true }).eq("user_id", user.id),
    supabase.from("keepers").select("id", { count: "exact", head: true }).eq("league_id", league.id),
    supabase.from("draft_plans").select("id", { count: "exact", head: true }).eq("league_id", league.id),
  ]);
  const latestDraft = drafts[0];
  const scoringType = deriveScoringType(sleeperLeague.scoring_settings);
  const settings = settingsRes.data;
  const keeperLeague = Boolean(settings?.keeper_enabled) || (sleeperLeague.settings?.max_keepers ?? 0) > 0;
  const historyCount = historyRes.count ?? 0;
  const rankingsCount = rankingsRes.count ?? 0;
  const keepersCount = keepersRes.count ?? 0;
  const plansCount = plansRes.count ?? 0;
  const base = `/leagues/${league.id}`;

  const steps = [
    {
      title: "League rules",
      body: "Size, scoring, roster and draft type from Sleeper, plus your keeper rule.",
      href: `${base}/settings`,
      status: settings?.confirmed ? "Confirmed" : "Check these",
      done: Boolean(settings?.confirmed),
    },
    ...(keeperLeague
      ? [
          {
            title: "Keepers",
            body: "Every team's best keeper for next year, priced against the pick it costs and adjusted for age.",
            href: `${base}/keepers`,
            status: keepersCount ? `${keepersCount} saved` : "Not set yet",
            done: keepersCount > 0,
          },
        ]
      : []),
    {
      title: "Rankings",
      body: "Upload your own board, or use Sleeper's. Shared across all your leagues.",
      href: "/rankings",
      status: rankingsCount ? `${rankingsCount} uploaded` : "Optional",
      done: rankingsCount > 0,
    },
    {
      title: "League history",
      body: "Past drafts and each manager's habits. The mock draft's opponents draft like them.",
      href: `${base}/history`,
      status: historyCount ? `${historyCount} season${historyCount === 1 ? "" : "s"}` : "Not synced yet",
      done: historyCount > 0,
    },
    {
      title: "Breakout shortlist",
      body: "Mid-round players with the profile of past top-12 surprises (young depth-chart starters). Star your targets for Draft day.",
      href: `${base}/breakouts`,
      status: "Pick targets",
      done: false,
    },
    {
      title: "Last draft review",
      body: "Last season's steals and busts against ADP, and which of those patterns are worth acting on this year.",
      href: `${base}/draft-review`,
      status: "Review",
      done: false,
    },
  ];

  return (
    <main className="mx-auto max-w-4xl px-4 py-10">
      <p className="eyebrow">Draft · Prep</p>
      <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight sm:text-4xl">{league.name}</h1>
      <div className="mt-3 flex flex-wrap gap-2 text-xs text-fg-muted">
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

      <div className="mt-8 grid gap-3 sm:grid-cols-2">
        {steps.map((step) => (
          <Link
            key={step.title}
            href={step.href}
            className="group flex flex-col rounded-xl border border-white/10 bg-white/5 p-5 transition hover:border-accent-400/40"
          >
            <div className="flex items-center justify-between gap-3">
              <h2 className="font-display text-base font-semibold">{step.title}</h2>
              <span
                className={`rounded-full px-2.5 py-0.5 text-xs font-medium ${
                  step.done ? "bg-good-500/20 text-good-300" : "bg-white/10 text-fg-subtle"
                }`}
              >
                {step.status}
              </span>
            </div>
            <p className="mt-2 flex-1 text-sm text-fg-subtle">{step.body}</p>
            <span className="mt-4 text-sm font-medium text-accent-300">Open &rarr;</span>
          </Link>
        ))}
      </div>

      <p className="mb-3 mt-10 text-sm font-medium text-fg-subtle">When you&apos;re set</p>
      <div className="grid gap-3 sm:grid-cols-2">
        <Link href={`${base}/simulate`} className="group rounded-xl border border-accent-400/40 bg-white/5 p-5">
          <p className="font-display font-semibold">
            Draft plan <span className="text-accent-300 transition group-hover:translate-x-0.5">&rarr;</span>
          </p>
          <p className="mt-1 text-sm text-fg-subtle">
            A pick-by-pick plan from hundreds of simulated drafts. Then practice it on the Mock draft tab.
            {plansCount ? ` ${plansCount} plan${plansCount === 1 ? "" : "s"} saved.` : ""}
          </p>
        </Link>
        <Link href={`${base}/live-draft`} className="group rounded-xl border border-white/10 bg-white/5 p-5 hover:border-accent-400/40">
          <p className="font-display font-semibold">
            Draft day <span className="text-accent-300 transition group-hover:translate-x-0.5">&rarr;</span>
          </p>
          <p className="mt-1 text-sm text-fg-subtle">Track your real draft pick by pick, with a recommendation when you&apos;re on the clock.</p>
        </Link>
      </div>
    </main>
  );
}
