import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import DeletePlanButton from "./delete-plan-button";

export default async function DraftPlansPage({
  params,
}: {
  params: { id: string };
}) {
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

  const { data: plans } = await supabase
    .from("draft_plans")
    .select("id, name, draft_slot, created_at, updated_at")
    .eq("league_id", league.id)
    .order("updated_at", { ascending: false });

  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <Link href={`/leagues/${league.id}/simulate`} className="text-sm text-accent-300 hover:underline">
        &larr; Draft plan
      </Link>
      <h1 className="mb-1 text-xl font-semibold">{league.name}: saved plans</h1>
      <p className="mb-6 text-sm text-fg-muted">
        Plans you saved from the Draft plan tab. Edit them here and keep one open on draft day.
      </p>

      {(!plans || plans.length === 0) && (
        <p className="text-sm text-fg-subtle">
          No saved plans yet. Build one on the{" "}
          <Link href={`/leagues/${league.id}/simulate`} className="text-accent-300 hover:underline">
            Draft plan
          </Link>{" "}
          tab and save it.
        </p>
      )}

      <ul className="space-y-2">
        {(plans ?? []).map((plan) => (
          <li
            key={plan.id}
            className="flex items-center justify-between rounded-lg border border-white/10 bg-white/5 px-4 py-3 hover:border-white/30"
          >
            <Link href={`/leagues/${league.id}/draft-plans/${plan.id}`} className="flex-1">
              <p className="font-medium">{plan.name}</p>
              <p className="text-sm text-fg-subtle">
                {plan.draft_slot ? `Slot ${plan.draft_slot} · ` : ""}
                Updated {new Date(plan.updated_at).toLocaleDateString()}
              </p>
            </Link>
            <DeletePlanButton planId={plan.id} />
          </li>
        ))}
      </ul>
    </main>
  );
}
