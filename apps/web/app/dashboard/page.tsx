import { redirect } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { LogoMark } from "@/components/logo";
import { LEAGUE_SECTIONS } from "@/lib/leagueNav";

export const metadata = { title: "Your leagues" };

export default async function DashboardPage() {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: leagues } = await supabase
    .from("leagues")
    .select("id, sleeper_league_id, name, season")
    .eq("user_id", user.id)
    .order("season", { ascending: false });

  return (
    <main className="mx-auto max-w-6xl px-4 py-12">
      <div className="mb-10 flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Dashboard</p>
          <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight sm:text-4xl">Your leagues</h1>
          <p className="mt-2 max-w-xl text-sm text-fg-subtle">
            Pick a league to draft, manage your season or follow the playoff race. Everything runs on simulations of your league&apos;s real
            rules, rosters and schedule.
          </p>
        </div>
        <div className="flex gap-3">
          <Link href="/connect-sleeper" className="btn-primary">
            + Connect a league
          </Link>
        </div>
      </div>

      {!leagues || leagues.length === 0 ? (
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
        <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {leagues.map((league) => (
            <li key={league.id}>
              {/* The card opens the league; the three section buttons jump straight
                  to Draft, Season or Playoffs (they used to look clickable but weren't). */}
              <div className="group relative rounded-xl border border-white/10 bg-white/5 p-5 transition hover:border-accent-400/40">
                <div className="flex items-start justify-between gap-3">
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-accent-400/25 to-brand2-400/20 font-display text-lg font-bold text-accent-100">
                    {league.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="rounded-full border border-white/10 px-2 py-0.5 text-[11px] text-fg-subtle">{league.season}</span>
                </div>
                <Link href={`/leagues/${league.id}`} className="mt-4 block font-display text-lg font-semibold after:absolute after:inset-0 after:rounded-xl after:content-['']">
                  {league.name}
                </Link>
                <p className="mt-1 text-xs text-fg-subtle">Sleeper league · {league.season}</p>
                <div className="relative z-10 mt-5 flex gap-2 text-xs">
                  {LEAGUE_SECTIONS.map((section) => (
                    <Link
                      key={section.key}
                      href={`/leagues/${league.id}${section.path}`}
                      className="rounded-md border border-white/10 bg-white/[0.04] px-2.5 py-1 text-fg-muted transition hover:border-accent-400/50 hover:text-accent-200"
                    >
                      {section.label}
                    </Link>
                  ))}
                </div>
              </div>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
