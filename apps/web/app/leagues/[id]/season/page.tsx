import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";

// The in-season tools.
const TOOLS: { title: string; body: string; path: string; icon: string }[] = [
  {
    title: "Start / sit",
    body: "The lineup that gives you the best chance to win this week's matchup, from 6,000 simulated games.",
    path: "start-sit",
    icon: "M4 6h16M4 12h16M4 18h10M18 16l2 2 3-4",
  },
  {
    title: "Waivers and FAAB",
    body: "Ranks free agents by how much each one adds to your starting lineup through the playoffs, with the drop to make and what to bid for a 50%, 75% or 90% chance to win the claim.",
    path: "waivers",
    icon: "M12 3v18M17 7.5C17 5.6 14.8 4 12 4S7 5.6 7 7.5 9.2 11 12 11s5 1.6 5 3.5S14.8 19 12 19s-5-1.6-5-3.5",
  },
  {
    title: "Trade calculator",
    body: "Pick players from both sides and see how the trade changes each team's title odds, playoff odds and starter points for the rest of the season.",
    path: "trade",
    icon: "M7 7h13l-4-4M17 17H4l4 4",
  },
  {
    title: "Track record",
    body: "How right the app has been this season: every saved prediction graded against what actually happened.",
    path: "track-record",
    icon: "M4 19h16M7 16V10M12 16V6M17 16v-3",
  },
];

export default async function SeasonPage({ params }: { params: { id: string } }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: league } = await supabase
    .from("leagues")
    .select("id, name, season")
    .eq("id", params.id)
    .eq("user_id", user.id)
    .single();
  if (!league) notFound();

  return (
    <main className="mx-auto max-w-5xl px-4 py-10">
      <p className="eyebrow">Season</p>
      <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight sm:text-4xl">Win this week, and the next.</h1>
      <p className="mb-8 mt-2 max-w-2xl text-sm text-white/55">
        Every in-season decision, simulated with your league&apos;s scoring, rosters and schedule. The Playoffs tab has the live playoff race.
      </p>
      <div className="grid gap-4 md:grid-cols-2">
        {TOOLS.map((tool) => (
          <Link key={tool.title} href={`/leagues/${league.id}/season/${tool.path}`} className="group block">
            <section className="flex h-full flex-col rounded-xl border border-white/10 bg-white/5 p-6 transition group-hover:border-emerald-400/40">
              <span className="mb-5 flex h-10 w-10 items-center justify-center rounded-xl bg-gradient-to-br from-emerald-400/20 to-cyan-400/15 text-emerald-200">
                <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                  <path d={tool.icon} />
                </svg>
              </span>
              <h2 className="font-display text-lg font-semibold">{tool.title}</h2>
              <p className="mt-2 flex-1 text-sm leading-relaxed text-white/55">{tool.body}</p>
              <span className="mt-5 text-sm font-medium text-emerald-300">Open &rarr;</span>
            </section>
          </Link>
        ))}
      </div>
    </main>
  );
}
