import { Suspense } from "react";
import { redirect } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { LogoMark } from "@/components/logo";
import { LEAGUE_SECTIONS } from "@/lib/leagueNav";
import { LeagueWeek, LeagueWeekSkeleton } from "./league-week";
import { Toolkit } from "./toolkit";

export const metadata = { title: "Your leagues" };
export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Home page after sign-in. In season it leads with this week for each
// current league (matchup, lineup, top pickup, playoff race, card of the
// week); everything else in the app sits in a compact toolkit below.
export default async function DashboardPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: leagues } = await supabase
    .from("leagues")
    .select("id, sleeper_league_id, name, season, sleeper_username")
    .eq("user_id", user.id)
    .order("season", { ascending: false });

  const latest = leagues?.length ? Math.max(...leagues.map((l) => Number(l.season))) : null;
  const current = (leagues ?? []).filter((l) => Number(l.season) === latest);
  const older = (leagues ?? []).filter((l) => Number(l.season) !== latest);

  return (
    <main className="mx-auto max-w-6xl px-4 py-8 sm:py-12">
      <div className="mb-6 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">This week</p>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight sm:text-4xl">Your leagues</h1>
          <p className="mt-2 max-w-xl text-sm text-fg-subtle">What to check before kickoff. Tap any tile for the full answer, or any player name for his card.</p>
        </div>
        <Link href="/connect-sleeper" className="btn-secondary">
          + Connect a league
        </Link>
      </div>

      {current.length === 0 ? (
        <div className="rounded-xl border border-white/10 bg-white/5 px-6 py-16 text-center">
          <LogoMark className="mx-auto mb-5 h-14 w-14" />
          <h2 className="text-xl font-semibold">Connect your first league</h2>
          <p className="mx-auto mb-6 mt-2 max-w-md text-sm text-fg-subtle">
            Link your Sleeper account and we&apos;ll pull in your league settings, rosters, schedule and draft history automatically.
          </p>
          <Link href="/connect-sleeper" className="btn-primary">
            Connect Sleeper
          </Link>
        </div>
      ) : (
        <div className="space-y-4">
          {current.map((league) => (
            <Suspense key={league.id} fallback={<LeagueWeekSkeleton name={league.name} />}>
              <LeagueWeek league={league} />
            </Suspense>
          ))}
        </div>
      )}

      {older.length > 0 && (
        <section className="mt-8">
          <h2 className="mb-2 text-sm font-medium text-fg-subtle">Past seasons</h2>
          <ul className="divide-y divide-white/5 rounded-xl border border-white/10 bg-white/[0.03] text-sm">
            {older.map((league) => (
              <li key={league.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-4 py-2.5">
                <Link href={`/leagues/${league.id}`} className="min-w-0 flex-1 font-medium hover:text-accent-200">
                  {league.name} <span className="font-normal text-fg-subtle">· {league.season}</span>
                </Link>
                <span className="flex gap-1.5 text-xs">
                  {LEAGUE_SECTIONS.map((s) => (
                    <Link key={s.key} href={`/leagues/${league.id}${s.path}`} className="text-fg-muted hover:text-accent-200">
                      {s.label}
                    </Link>
                  ))}
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <Toolkit leagueId={current[0]?.id ?? null} />
    </main>
  );
}
