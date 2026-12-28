import { redirect, notFound } from "next/navigation";
import Link from "next/link";
import { DRAFT_LESSONS, FINISH_CAP, type ReviewRow } from "@fantasy-labs/engine";
import { createClient } from "@/lib/supabase/server";
import { loadDraftReview } from "@/lib/draftReview";

// Draft > Prep > Last draft review: who beat their ADP by 12+ spots, who
// missed it by 12+, and what 7 seasons of that say for this year's draft.
// Display only (docs/backtests/steals-and-busts.md).
export default async function DraftReviewPage({ params }: { params: { id: string } }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: league } = await supabase
    .from("leagues")
    .select("id, sleeper_league_id, name")
    .eq("id", params.id)
    .eq("user_id", user.id)
    .single();
  if (!league) notFound();

  const review = await loadDraftReview(league.sleeper_league_id).catch(() => null);
  const base = `/leagues/${league.id}`;

  return (
    <main className="mx-auto max-w-5xl px-4 py-10">
      <Link href={base} className="text-sm text-fg-subtle hover:underline">
        &larr; Prep
      </Link>
      <p className="eyebrow mt-3">Draft · Prep</p>
      <h1 className="mt-2 font-display text-2xl font-semibold tracking-tight sm:text-3xl">
        Last draft review{review ? `: ${review.season}` : ""}
      </h1>

      {!review ? (
        <p className="mt-4 text-sm text-fg-subtle">
          No finished draft with games played yet. This fills in once a season has been drafted and played on Sleeper.
        </p>
      ) : (
        <>
          <p className="mt-3 max-w-3xl text-sm text-fg-muted">
            Every drafted QB, RB, WR and TE, comparing where Sleeper&apos;s ADP had him with where he really finished
            {review.inProgress ? " so far" : ""} ({review.weeksCounted} weeks, your league&apos;s scoring). &ldquo;Finished&rdquo; is the
            hindsight re-draft order: points above a replacement-level player at his position, so QBs and WRs share one list like
            ADP. A steal beat his ADP by {review.threshold}+ spots, a bust missed it by {review.threshold}+.
          </p>

          <div className="mt-6 grid gap-3 sm:grid-cols-3">
            <Stat label="Steals" value={String(review.steals.length)} sub={`${review.threshold}+ spots better than ADP`} />
            <Stat label="Busts" value={String(review.busts.length)} sub={`${Math.round(review.bustsHurtShare * 100)}% of them missed 4+ games`} />
            <Stat label="Close to ADP" value={String(review.inLine)} sub={`within ${review.threshold - 1} spots`} />
          </div>

          <div className="mt-4 overflow-x-auto rounded-lg border border-white/10">
            <table className="w-full text-left text-sm">
              <thead className="bg-white/5 text-fg-subtle">
                <tr>
                  <th className="px-3 py-2">Rounds</th>
                  <th className="px-3 py-2">Drafted</th>
                  <th className="px-3 py-2">Steals</th>
                  <th className="px-3 py-2">Busts</th>
                </tr>
              </thead>
              <tbody>
                {review.byRound.map((b) => (
                  <tr key={b.band} className="border-t border-white/10">
                    <td className="px-3 py-2">{b.band}</td>
                    <td className="px-3 py-2 text-fg-muted">{b.drafted}</td>
                    <td className="px-3 py-2 text-fg-muted">{b.steals}</td>
                    <td className="px-3 py-2 text-fg-muted">{b.busts}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <section className="mt-10">
            <h2 className="font-display text-lg font-semibold">What to take into this year&apos;s draft</h2>
            <p className="mt-1 text-xs text-fg-subtle">
              Tested on 7 seasons of players (2020-2026) and a replay of 10,684 real teams from 5,330 Sleeper drafts. Only what held
              up changes the app&apos;s rankings.
            </p>
            <ul className="mt-3 space-y-3">
              {DRAFT_LESSONS.map((l) => (
                <li key={l.finding} className="rounded-lg border border-white/10 bg-white/5 p-4 text-sm">
                  <p className="font-medium">{l.finding}</p>
                  <p className="mt-1 text-fg-subtle">Track record: {l.record}</p>
                  <p className="mt-1 text-fg-muted">In the app: {l.inApp}</p>
                </li>
              ))}
            </ul>
          </section>

          <ReviewTable title="Steals" rows={review.steals} />
          <ReviewTable title="Busts" rows={review.busts} />

          {review.undrafted.length > 0 && (
            <section className="mt-10">
              <h2 className="font-display text-lg font-semibold">Best players nobody drafted</h2>
              <ul className="mt-3 grid gap-2 text-sm sm:grid-cols-2">
                {review.undrafted.map((u) => (
                  <li key={u.playerId} className="rounded-md bg-white/5 px-3 py-2">
                    {review.undraftedNames[u.playerId]} <span className="text-fg-subtle">{u.position}</span>
                    <span className="float-right text-fg-muted">finished #{u.finishRank}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </main>
  );
}

function Stat({ label, value, sub }: { label: string; value: string; sub: string }) {
  return (
    <div className="rounded-xl border border-white/10 bg-white/5 p-4">
      <p className="text-xs uppercase tracking-wide text-fg-subtle">{label}</p>
      <p className="mt-1 font-display text-2xl font-semibold">{value}</p>
      <p className="mt-1 text-xs text-fg-subtle">{sub}</p>
    </div>
  );
}

function ReviewTable({ title, rows }: { title: string; rows: ReviewRow[] }) {
  if (rows.length === 0) return null;
  return (
    <section className="mt-10">
      <h2 className="font-display text-lg font-semibold">
        {title} <span className="text-sm font-normal text-fg-subtle">({rows.length})</span>
      </h2>
      <div className="mt-3 overflow-x-auto rounded-lg border border-white/10">
        <table className="w-full text-left text-sm">
          <thead className="bg-white/5 text-fg-subtle">
            <tr>
              <th className="px-3 py-2">Player</th>
              <th className="px-3 py-2">Drafted</th>
              <th className="px-3 py-2">ADP</th>
              <th className="px-3 py-2">Finished</th>
              <th className="px-3 py-2">Spots</th>
              <th className="px-3 py-2">Points</th>
              <th className="px-3 py-2">Notes</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.playerId} className="border-t border-white/10">
                <td className="px-3 py-2 font-medium">
                  {r.name} <span className="text-xs text-fg-subtle">{r.position}</span>
                </td>
                <td className="px-3 py-2 text-fg-muted">
                  Pick {r.pickNo} <span className="text-xs text-fg-subtle">{r.team}</span>
                </td>
                <td className="px-3 py-2 text-fg-muted">{r.adpRank}</td>
                <td className="px-3 py-2 text-fg-muted">
                  {r.finishRank >= FINISH_CAP ? `${FINISH_CAP}+` : r.finishRank}{" "}
                  <span className="text-xs text-fg-subtle">
                    {r.position}
                    {r.positionFinish}
                  </span>
                </td>
                <td className={`px-3 py-2 font-medium ${r.spots > 0 ? "text-good-300" : "text-bad-300"}`}>
                  {r.spots > 0 ? `+${r.spots}` : r.spots}
                </td>
                <td className="px-3 py-2 text-fg-muted">{r.points}</td>
                <td className="px-3 py-2 text-xs text-fg-subtle">{r.notes.join(", ")}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}
