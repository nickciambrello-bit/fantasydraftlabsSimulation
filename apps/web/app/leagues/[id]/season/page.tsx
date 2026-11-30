import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

// Placeholder for the in-season tools. Each card says what the tool will do
// and is replaced by the real page as it ships.
const TOOLS = [
  {
    title: "Start / sit",
    body: "Weekly lineup advice from simulated matchups, using injuries, depth charts, Vegas lines and weather.",
  },
  {
    title: "Waiver recommender",
    body: "Ranks free agents by how much each one raises your weekly win odds and playoff odds.",
  },
  {
    title: "FAAB range",
    body: "A bid range for each target, based on how your league has actually bid in past seasons.",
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
        In-season tools are being built. Until then, the Playoffs tab has the live playoff race.
      </p>
      <div className="grid gap-4 sm:grid-cols-2">
        {TOOLS.map((tool) => (
          <section key={tool.title} className="rounded-xl border border-white/10 bg-white/5 p-5">
            <div className="mb-2 flex items-center justify-between">
              <h2 className="font-medium">{tool.title}</h2>
              <span className="rounded-full bg-white/10 px-2 py-0.5 text-xs text-white/60">Coming soon</span>
            </div>
            <p className="text-sm text-white/60">{tool.body}</p>
          </section>
        ))}
      </div>
    </main>
  );
}
