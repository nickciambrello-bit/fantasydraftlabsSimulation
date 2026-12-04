import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { loadBanter } from "@/lib/banter/load";
import ShareTile from "./share-tile";
import RoastPicker from "./roast-picker";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Trash talk: shareable cards for the league group chat, built from real
// results and the app's own odds (nothing new is predicted here).
export default async function TrashTalkPage({ params, searchParams }: { params: { id: string }; searchParams: { week?: string } }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: league } = await supabase.from("leagues").select("id, name, sleeper_league_id").eq("id", params.id).eq("user_id", user.id).single();
  if (!league) notFound();

  const b = await loadBanter(league.sleeper_league_id, { supabase, week: searchParams.week ? Number(searchParams.week) : undefined });
  const main = b.cards.filter((c) => !c.id.startsWith("roast-"));
  const roasts = b.cards
    .filter((c) => c.id.startsWith("roast-"))
    .map((c) => ({ id: c.id, team: b.roasts.find((r) => `roast-${r.rosterId}` === c.id)?.team ?? c.title, caption: c.caption, src: c.imagePath }));
  const base = `/leagues/${league.id}/trash-talk`;

  return (
    <main className="mx-auto max-w-6xl px-4 py-8">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-xl font-semibold">Trash talk</h1>
          <p className="mt-1 max-w-2xl text-sm text-fg-muted">
            Ready-made cards for the league group chat. Tap <strong>Share</strong> on your phone to send the picture and caption straight to
            iMessage, WhatsApp or GroupMe. Every number is a real Sleeper result or the app&apos;s own odds.
          </p>
        </div>
        {b.weeksPlayed.length > 1 && (
          <nav aria-label="Week" className="flex max-w-full gap-1 overflow-x-auto text-sm">
            {[...b.weeksPlayed].reverse().map((w) => (
              <Link
                key={w}
                href={w === b.weeksPlayed[b.weeksPlayed.length - 1] ? base : `${base}?week=${w}`}
                aria-current={w === b.week ? "page" : undefined}
                className={`shrink-0 rounded-full px-2.5 py-1 ${w === b.week ? "bg-accent-500/15 text-accent-200" : "text-fg-subtle hover:bg-white/5 hover:text-fg"}`}
              >
                Wk {w}
              </Link>
            ))}
          </nav>
        )}
      </div>

      {b.week === null ? (
        <p className="mt-6 rounded-xl border border-white/10 bg-white/5 p-5 text-sm text-fg-muted">No games played yet this season. Cards show up after week 1.</p>
      ) : (
        <>
          <h2 className="mb-3 mt-8 font-display text-lg font-semibold">Week {b.week} cards</h2>
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {main.map((c) => (
              <ShareTile key={c.id} id={c.id} title={c.title} caption={c.caption} src={c.imagePath} />
            ))}
          </div>

          <h2 className="mb-1 mt-10 font-display text-lg font-semibold">Roast a team</h2>
          <p className="mb-3 text-sm text-fg-muted">The hottest material on each team: bench points, streaks, schedule luck, bad trades and long odds. Pick your target.</p>
          <RoastPicker cards={roasts} />

          {b.rivalries.length > 0 && (
            <section className="mt-10">
              <h2 className="mb-2 font-display text-lg font-semibold">Week {b.currentWeek} matchups: the history</h2>
              <ul className="divide-y divide-white/5 rounded-xl border border-white/10 bg-white/[0.03] text-sm">
                {b.rivalries.map((r, i) => (
                  <li key={i} className="flex flex-wrap items-baseline justify-between gap-2 px-4 py-2.5">
                    <span className="font-medium">
                      {r.a} vs {r.b}
                    </span>
                    <span className="text-fg-muted">
                      {r.text}
                      {r.aWinPct !== null && <span className="text-fg-subtle"> · {r.aWinPct >= 50 ? `${r.a} ${Math.round(r.aWinPct)}%` : `${r.b} ${Math.round(100 - r.aWinPct)}%`} to win</span>}
                    </span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}

      <section className="mt-10 rounded-2xl border border-accent-500/25 bg-accent-500/[0.06] p-5 text-sm">
        <h2 className="font-display text-base font-semibold">Make a video or a hype post with Claude</h2>
        <p className="mt-1 text-fg-muted">
          With the Fantasy Draft Labs connector in Claude, ask something like: <em>&quot;Use league_storylines and write a 60-second trash-talk video
          script for week {b.week ?? b.currentWeek}, roasting the Bench blunder winner.&quot;</em> Claude gets the same awards, rankings, roasts and
          head-to-head history, plus links to these pictures.
        </p>
        <Link href="/connect-ai" className="mt-3 inline-block text-accent-300 hover:underline">
          Set up the Claude connector
        </Link>
      </section>
    </main>
  );
}
