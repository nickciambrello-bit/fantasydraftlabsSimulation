import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import LiveDraftClient from "./live-draft-client";

export default async function DraftDayPage({ params }: { params: { id: string } }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: league } = await supabase.from("leagues").select("id, name").eq("id", params.id).eq("user_id", user.id).single();
  if (!league) notFound();

  const { data: rankingSources } = await supabase
    .from("ranking_sources")
    .select("id, name")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  return (
    <main className="mx-auto max-w-6xl px-4 py-10">
      <p className="text-xs uppercase tracking-wide text-fg-subtle">Draft day</p>
      <h1 className="mb-1 text-xl font-semibold">{league.name}: Draft day</h1>
      <p className="mb-6 text-sm text-fg-muted">
        Follows your real Sleeper draft as it happens. Every pick shows up here within a few seconds: who&apos;s left, what your roster still needs,
        who&apos;s likely to be there at your next pick, and on your turn, which pick leaves you with the best roster.
      </p>
      <LiveDraftClient leagueId={league.id} rankingSources={rankingSources ?? []} />
    </main>
  );
}
