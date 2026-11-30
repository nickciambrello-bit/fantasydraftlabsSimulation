import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";

// Placeholder for the in-season tools. Each card says what the tool will do
// and is replaced by the real page as it ships.
const TOOLS: { title: string; body: string; path?: string }[] = [
  {
    title: "Start / sit",
    body: "The lineup that gives you the best chance to win this week's matchup, from 6,000 simulated games.",
    path: "start-sit",
  },
  {
    title: "Waiver recommender",
    body: "Ranks free agents by how much each one adds to your starting lineup over the rest of the season, with the drop to make.",
    path: "waivers",
  },
  {
    title: "FAAB range",
    body: "A bid range for each target, based on how your league has actually bid in past seasons.",
    path: "waivers",
  },
  {
    title: "Trade calculator",
    body: "Compares both sides of a player trade by the change in each team's rest-of-season and playoff odds.",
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
    <main className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="mb-1 text-xl font-semibold">{league.name}: Season</h1>
      <p className="mb-8 text-sm text-white/60">
        Start/sit is live. The other in-season tools are on the way, and the Playoffs tab has the live playoff race.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        {TOOLS.map((tool) => {
          const card = (
            <section className={`h-full rounded-xl border p-5 ${tool.path ? "border-emerald-400/40 bg-emerald-500/5 hover:bg-emerald-500/10" : "border-white/10 bg-white/5"}`}>
              <div className="mb-2 flex items-center justify-between">
                <h2 className="font-medium">{tool.title}</h2>
                <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs text-white/60">
                  {tool.path ? "Open" : "Coming soon"}
                </span>
              </div>
              <p className="text-sm text-white/60">{tool.body}</p>
            </section>
          );
          return tool.path ? (
            <Link key={tool.title} href={`/leagues/${league.id}/season/${tool.path}`}>{card}</Link>
          ) : (
            <div key={tool.title}>{card}</div>
          );
        })}
      </div>
    </main>
  );
}
