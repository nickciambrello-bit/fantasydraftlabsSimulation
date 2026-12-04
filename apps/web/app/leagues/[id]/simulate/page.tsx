import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import DraftPlanClient from "./draft-plan-client";
import Link from "next/link";

export default async function SimulatePage({ params, searchParams }: { params: { id: string }; searchParams: { slot?: string } }) {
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
      <div className="flex items-center justify-between gap-3">
        <p className="text-xs uppercase tracking-wide text-fg-subtle">Draft plan</p>
        <Link href={`/leagues/${league.id}/draft-plans`} className="text-sm text-accent-300 hover:underline">
          Saved plans &rarr;
        </Link>
      </div>
      <h1 className="mb-1 text-xl font-semibold">{league.name}: Draft Plan</h1>
      <p className="mb-6 text-sm text-fg-muted">
        Simulates hundreds of full drafts in your league&apos;s exact setup for each opening strategy, finds the one that leaves you with the best
        roster, and turns it into a pick-by-pick plan: who to target, who&apos;s likely still there, and when to change course. Then
        practice it in the mock draft.
      </p>
      <DraftPlanClient leagueId={league.id} rankingSources={rankingSources ?? []} initialSlot={Number(searchParams.slot) || null} />
    </main>
  );
}
