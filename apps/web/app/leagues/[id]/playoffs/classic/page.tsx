import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";

// The playoff tracker is a self-contained page (public/playoff-tracker) that
// reads live data from the public Sleeper API in the browser. It is embedded
// here for this league until it is rebuilt on the shared engine.
export default async function ClassicTrackerPage({ params }: { params: { id: string } }) {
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

  const trackerUrl = `/playoff-tracker/index.html?league=${encodeURIComponent(league.sleeper_league_id)}`;

  return (
    <main className="flex h-[calc(100vh-49px)] flex-col">
      <div className="mx-auto flex w-full max-w-5xl items-center justify-between px-4 py-2 text-sm">
        <a href={`/leagues/${league.id}/playoffs`} className="text-white/60 hover:underline">&larr; Playoff race</a>
        <a href={trackerUrl} target="_blank" rel="noopener" className="text-white/50 hover:underline">
          Open full screen
        </a>
      </div>
      <iframe
        title={`${league.name} playoff tracker`}
        src={trackerUrl}
        className="w-full flex-1 border-0"
      />
    </main>
  );
}
