import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import DraftSlotsClient from "./draft-slots-client";
import MockPlanTabs from "../mock-plan-tabs";

export default async function DraftSlotsPage({ params }: { params: { id: string } }) {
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
      <MockPlanTabs leagueId={league.id} active="slots" />
      <p className="text-xs uppercase tracking-wide text-white/40">Draft slot finder</p>
      <h1 className="mb-1 text-xl font-semibold">{league.name}: Which pick should you take?</h1>
      <p className="mb-6 text-sm text-white/60">
        In JandO the Royal Rumble decides the order teams choose their draft slots. This shows what each slot is worth, so you know which to take when it's your turn. For every pick from 1 to the last, it simulates full
        drafts with each team&apos;s likely keeper off the board (and using up his keeper-round pick), traded picks and every manager&apos;s habits,
        then shows the starting lineup you usually end up with, its points as a range, and what to take at each pick.
      </p>
      <DraftSlotsClient leagueId={league.id} rankingSources={rankingSources ?? []} />
    </main>
  );
}
