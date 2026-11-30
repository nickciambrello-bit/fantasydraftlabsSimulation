import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import DraftPlanClient from "./draft-plan-client";

export default async function SimulatePage({ params }: { params: { id: string } }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: league } = await supabase
    .from("leagues")
    .select("id, name")
    .eq("id", params.id)
    .eq("user_id", user.id)
    .single();
  if (!league) notFound();

  const { data: rankingSources } = await supabase
    .from("ranking_sources")
    .select("id, name")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  return (
    <main className="mx-auto max-w-5xl px-4 py-10">
      <Link href={`/leagues/${league.id}`} className="text-sm text-white/50 hover:underline">
        &larr; Back to league
      </Link>
      <p className="mt-3 text-xs uppercase tracking-wide text-white/40">Simulation &amp; draft plan</p>
      <h1 className="mb-1 text-xl font-semibold">{league.name}: Draft Plan</h1>
      <p className="mb-6 text-sm text-white/60">
        Simulates hundreds of full drafts in your league&apos;s exact setup for each opening strategy, finds the one that leaves you with the best
        roster, and turns it into a pick-by-pick plan: who to target, who&apos;s likely still there, and when to change course.{" "}
        <Link href={`/leagues/${league.id}/draft-plans`} className="text-emerald-300 hover:underline">
          Saved plans
        </Link>
      </p>
      <DraftPlanClient leagueId={league.id} rankingSources={rankingSources ?? []} />
    </main>
  );
}
