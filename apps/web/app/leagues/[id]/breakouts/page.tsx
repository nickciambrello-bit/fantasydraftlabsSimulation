import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { BREAKOUT_EXAMPLES, BREAKOUT_TRACK_RECORD } from "@fantasy-labs/engine";
import { createClient } from "@/lib/supabase/server";
import { loadBreakoutShortlist } from "@/lib/breakouts";
import BreakoutList from "./breakout-list";

const pct = (x: number) => `${Math.round(x * 100)}%`;

// Draft > Prep > Breakout shortlist: mid-round players with the profile of
// past top-12 finishers, to mark as targets before draft day. Display only.
export default async function BreakoutsPage({ params }: { params: { id: string } }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: league } = await supabase.from("leagues").select("id, sleeper_league_id, name").eq("id", params.id).eq("user_id", user.id).single();
  if (!league) notFound();

  const list = await loadBreakoutShortlist(league.sleeper_league_id).catch(() => null);
  const T = BREAKOUT_TRACK_RECORD;

  return (
    <main className="mx-auto max-w-5xl px-4 py-10">
      <Link href={`/leagues/${league.id}`} className="text-sm text-fg-subtle hover:underline">
        &larr; Prep
      </Link>
      <p className="eyebrow mt-3">Draft · Prep</p>
      <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight sm:text-3xl">Breakout shortlist{list ? `: ${list.season}` : ""}</h1>
      <p className="mt-3 max-w-3xl text-sm text-fg-muted">
        Every year about 12 RBs, WRs and TEs finish top 12 at their position after being drafted outside it (Bucky Irving, Matthew
        Golden, Chuba Hubbard). These are this year&apos;s players in that price range, sorted by the profile that hit most often.
        Star the ones you believe in: Draft day marks them on the board.
      </p>

      <div className="mt-6 grid gap-3 sm:grid-cols-3">
        <Tile label="Young starter + NFL 1st-rounder" value={pct(T["young-starter-1st"].rate)} sub={`finished top 12 (same-price players ${pct(T["young-starter-1st"].sameprice)})`} />
        <Tile label="Young starter (first 3 seasons)" value={pct(T["young-starter"].rate)} sub={`finished top 12 (same price ${pct(T["young-starter"].sameprice)})`} />
        <Tile label="Young backup" value={pct(T.youngBackup.rate)} sub={`finished top 12 (same price ${pct(T.youngBackup.sameprice)})`} />
      </div>
      <p className="mt-3 text-xs text-fg-subtle">
        2020-2026, {T.everyone.n} players drafted 13th-48th at RB/WR (13th-24th at TE); {pct(T.everyone.rate)} of all of them hit. Price matters most:{" "}
        {T.byPrice.map((b) => `${b.range} ${pct(b.rate)}`).join(", ")}. The profile is a tie-breaker: as a price bump in the draft replay it
        cost points, so don&apos;t reach more than a few picks. Depth charts are Sleeper&apos;s and change all summer, so check again close to the draft.
      </p>

      {list && list.rows.length > 0 ? (
        <BreakoutList leagueId={league.id} season={list.season} rows={list.rows} />
      ) : (
        <p className="mt-8 text-sm text-fg-subtle">No ADP for next season yet. This fills in once Sleeper posts it.</p>
      )}

      <section className="mt-10">
        <h2 className="font-display text-lg font-semibold">The last 3 seasons: every young starter drafted outside the top 12</h2>
        <div className="mt-3 space-y-3">
          {BREAKOUT_EXAMPLES.map((e) => (
            <div key={e.season} className="rounded-lg border border-white/10 bg-white/5 p-4 text-sm">
              <p className="font-medium">{e.season}</p>
              <p className="mt-1 text-good-300">Hit: {e.hits.join(", ")}</p>
              <p className="mt-1 text-fg-subtle">Missed: {e.misses.join(", ")}</p>
            </div>
          ))}
        </div>
      </section>
    </main>
  );
}

function Tile({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-4">
      <p className="text-xs uppercase tracking-wide text-fg-subtle">{label}</p>
      <p className="mt-1 font-display text-2xl font-semibold">{value}</p>
      <p className="mt-1 text-xs text-fg-subtle">{sub}</p>
    </div>
  );
}
