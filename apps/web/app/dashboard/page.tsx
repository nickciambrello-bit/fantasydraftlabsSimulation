import { redirect } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { LogoMark } from "@/components/logo";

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
          <p className="mt-2 max-w-xl text-sm text-white/55">
            Pick a league to draft, manage your season or follow the playoff race. Everything runs on simulations of your league&apos;s real
            rules, rosters and schedule.
          </p>
        </div>
        <div className="flex gap-3">
          <Link href="/rankings" className="btn-secondary">
            Rankings
          </Link>
          <Link href="/connect-ai" className="btn-secondary">
            Chat in Claude
          </Link>
          <Link href="/connect-sleeper" className="btn-primary">
            + Connect a league
          </Link>
        </div>
      </div>

      {!leagues || leagues.length === 0 ? (
        <div className="rounded-xl border border-white/10 bg-white/5 px-6 py-16 text-center">
          <LogoMark className="mx-auto mb-5 h-14 w-14" />
          <h2 className="text-xl font-semibold">Connect your first league</h2>
          <p className="mx-auto mb-6 mt-2 max-w-md text-sm text-white/55">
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
              <Link href={`/leagues/${league.id}`} className="group block rounded-xl border border-white/10 bg-white/5 p-5 hover:border-emerald-400/40">
                <div className="flex items-start justify-between gap-3">
                  <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400/25 to-cyan-400/20 font-display text-lg font-bold text-emerald-100">
                    {league.name.slice(0, 1).toUpperCase()}
                  </span>
                  <span className="rounded-full border border-white/10 px-2 py-0.5 text-[11px] text-white/50">{league.season}</span>
                </div>
                <p className="mt-4 font-display text-lg font-semibold">{league.name}</p>
                <p className="mt-1 text-xs text-white/45">Sleeper league</p>
                <div className="mt-5 flex gap-2 text-[11px] text-white/55">
                  {["Draft", "Season", "Playoffs"].map((s) => (
                    <span key={s} className="rounded-md bg-white/[0.05] px-2 py-1">
                      {s}
                    </span>
                  ))}
                  <span className="ml-auto text-emerald-300 opacity-0 transition group-hover:opacity-100">Open &rarr;</span>
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </main>
  );
}
