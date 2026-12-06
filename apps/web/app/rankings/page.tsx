import { redirect } from "next/navigation";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import ImportSleeperDefaultButton from "./import-sleeper-default-button";
import DeleteRankingButton from "./delete-ranking-button";
import { OurRankings } from "@/components/our-rankings";
import { parsePos, parseView } from "@/lib/expertRankings";

export const dynamic = "force-dynamic";

export default async function RankingsPage({ searchParams }: { searchParams: { view?: string; pos?: string } }) {
  const view = parseView(searchParams.view);
  const pos = parsePos(searchParams.pos);
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: sources } = await supabase
    .from("ranking_sources")
    .select("id, name, source_type, created_at")
    .eq("user_id", user.id)
    .order("created_at", { ascending: false });

  const sourceIds = (sources ?? []).map((s) => s.id);

  const { data: entries } =
    sourceIds.length > 0
      ? await supabase
          .from("ranking_entries")
          .select("ranking_source_id, sleeper_player_id")
          .in("ranking_source_id", sourceIds)
      : { data: [] };

  const countsBySource: Record<string, { total: number; matched: number }> = {};
  for (const entry of entries ?? []) {
    countsBySource[entry.ranking_source_id] ??= { total: 0, matched: 0 };
    countsBySource[entry.ranking_source_id].total += 1;
    if (entry.sleeper_player_id) countsBySource[entry.ranking_source_id].matched += 1;
  }

  return (
    <main className="mx-auto max-w-2xl px-4 py-10">
      <Link href="/dashboard" className="text-sm text-fg-subtle hover:underline">
        &larr; Back to dashboard
      </Link>

      <div className="mb-6 mt-3 flex items-center justify-between">
        <div>
          <h1 className="text-xl font-semibold">Rankings</h1>
          <p className="text-sm text-fg-muted">
            All your rankings in one place: boards you import from FantasyPros, Footballguys or anywhere else, Sleeper&apos;s
            default, and our own Fantasy Draft Labs rankings below.
          </p>
        </div>
      </div>

      <h2 className="mb-1 text-lg font-semibold">Your imported rankings</h2>
      <p className="mb-4 text-sm text-fg-muted">
        Pick one on Draft plan, Mock draft or Draft day to set the order players come off the board.
      </p>
      <div className="mb-6 flex flex-wrap gap-3">
        <Link
          href="/rankings/upload"
          className="rounded-md bg-accent-500 px-4 py-2 text-sm font-medium text-black hover:bg-accent-400"
        >
          Import FantasyPros, Footballguys or any rankings
        </Link>
        <ImportSleeperDefaultButton />
      </div>

      {(!sources || sources.length === 0) && (
        <p className="text-sm text-fg-subtle">
          No ranking sources yet. Upload a file or import Sleeper's default
          to get started.
        </p>
      )}

      <ul className="space-y-2">
        {(sources ?? []).map((source) => {
          const counts = countsBySource[source.id] ?? { total: 0, matched: 0 };
          return (
            <li
              key={source.id}
              className="flex items-center justify-between rounded-lg border border-white/10 bg-white/5 px-4 py-3"
            >
              <div>
                <p className="font-medium">
                  <Link href={`/rankings/${source.id}`} className="hover:underline">
                    {source.name}
                  </Link>
                </p>
                <p className="text-sm text-fg-subtle">
                  {counts.total} players
                  {counts.total > 0 && ` · ${counts.matched} matched to Sleeper`}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <Link
                  href={`/rankings/${source.id}`}
                  className="text-sm text-fg-subtle hover:text-fg-muted hover:underline"
                >
                  View
                </Link>
                <DeleteRankingButton sourceId={source.id} />
              </div>
            </li>
          );
        })}
      </ul>

      <section id="ours" className="mt-12 scroll-mt-20 border-t border-white/10 pt-8">
        <h2 className="text-lg font-semibold">Fantasy Draft Labs rankings</h2>
        <p className="mt-1 text-sm text-fg-muted">
          Our own weekly and draft rankings, half-PPR, built only from public NFL stats with our own model. Weekly ranks sort
          by expected points: points if he plays times the chance he plays. Anyone can see them on the{" "}
          <Link href="/expert-rankings" className="text-accent-400 hover:underline">public rankings page</Link>.
        </p>
        <OurRankings view={view} pos={pos} href={(v, p) => `/rankings?view=${v}&pos=${p}#ours`} />
      </section>
    </main>
  );
}
