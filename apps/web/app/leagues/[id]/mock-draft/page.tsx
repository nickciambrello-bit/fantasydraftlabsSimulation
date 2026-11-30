import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import MockDraftClient from "./mock-draft-client";

export default async function MockDraftPage({ params }: { params: { id: string } }) {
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
    <main className="mx-auto max-w-6xl px-4 py-10">
      <Link href={`/leagues/${league.id}`} className="text-sm text-white/50 hover:underline">
        &larr; Back to league
      </Link>
      <p className="mt-3 text-xs uppercase tracking-wide text-white/40">Draft room</p>
      <h1 className="mb-1 text-xl font-semibold">{league.name}: Mock Draft</h1>
      <p className="mb-6 text-sm text-white/60">
        Your league&apos;s exact draft: keepers, traded picks, the Royal Rumble order and every manager&apos;s habits. On each of your picks, the
        recommender plays the rest of the draft out for every option and tells you which one leaves you with the best roster.
      </p>
      <MockDraftClient leagueId={league.id} rankingSources={rankingSources ?? []} />
    </main>
  );
}
