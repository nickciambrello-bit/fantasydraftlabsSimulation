// Public rankings page (no sign-in): our own weekly and draft rankings, half-PPR, made only from public NFL stats.
// FantasyPros' accuracy contest asks entrants to publish their rankings; this is that page.
import Link from "next/link";
import type { Metadata } from "next";
import { ourProjections } from "@fantasy-labs/engine/our-projections";
import { Logo } from "@/components/logo";
import { RANK_POSITIONS, draftList, parsePos, parseView, weeklyList, type RankList } from "@/lib/expertRankings";

export const metadata: Metadata = {
  title: "Fantasy Draft Labs rankings: weekly and draft, half-PPR",
  description: "Our own fantasy football rankings, built from public NFL stats with our own model. Updated daily in season.",
};

export const dynamic = "force-dynamic";

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" }) + " ET";

export default function ExpertRankingsPage({ searchParams }: { searchParams: { view?: string; pos?: string } }) {
  const view = parseView(searchParams.view);
  const pos = parsePos(searchParams.pos);
  const weekly = weeklyList(ourProjections, pos);
  const list: RankList | null = view === "weekly" ? weekly : draftList(ourProjections, pos);
  const tab = (v: string, p: string, label: string, active: boolean) => (
    <Link
      key={v + p}
      href={`/expert-rankings?view=${v}&pos=${p}`}
      className={`rounded-md px-3 py-1.5 text-sm ${active ? "bg-accent-500 font-medium text-black" : "bg-white/5 text-fg hover:bg-white/10"}`}
    >
      {label}
    </Link>
  );
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <Link href="/" className="inline-flex items-center gap-2"><Logo /></Link>
      <h1 className="mt-6 text-2xl font-semibold">Fantasy Draft Labs rankings</h1>
      <p className="mt-2 text-sm text-fg-muted">
        Our own rankings, half-PPR. Built only from public NFL stats (nflverse) with our own model: no other site&apos;s
        projections or rankings go into them. Weekly ranks sort by expected points: points if he plays times the chance
        he plays.
      </p>

      <div className="mt-6 flex flex-wrap gap-2">
        {tab("weekly", pos, weekly ? `Week ${weekly.week}` : "Weekly", view === "weekly")}
        {tab("draft", pos, `${ourProjections.season} draft`, view === "draft")}
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        {RANK_POSITIONS.map((p) => tab(view, p, p, p === pos))}
      </div>

      {!list ? (
        <p className="mt-8 text-sm text-fg-muted">No weekly rankings right now. They come back when the season starts.</p>
      ) : (
        <>
          <p className="mt-6 text-xs text-fg-muted">
            Updated {fmtDate(list.madeAt)}.
            {list.inactivesCheckedAt ? ` Game-day inactives checked ${fmtDate(list.inactivesCheckedAt)}.` : ""} Download:{" "}
            <a className="text-accent-400 hover:underline" href={`/api/expert-rankings?view=${view}&pos=${pos}&format=tsv`}>tab-delimited</a>
            {" · "}
            <a className="text-accent-400 hover:underline" href={`/api/expert-rankings?view=${view}&pos=${pos}&format=csv`}>CSV</a>
          </p>
          <table className="mt-3 w-full text-sm">
            <thead>
              <tr className="border-b border-white/10 text-left text-xs uppercase text-fg-muted">
                <th className="py-2 pr-2">#</th>
                <th className="py-2 pr-2">Player</th>
                <th className="py-2 pr-2">Team</th>
                {view === "weekly" && <th className="py-2 pr-2">Opp</th>}
                <th className="py-2 pr-2 text-right">{view === "weekly" ? "Exp. pts" : "Season pts"}</th>
                <th className="py-2 pl-3">Note</th>
              </tr>
            </thead>
            <tbody>
              {list.rows.map((r) => (
                <tr key={r.rank} className="border-b border-white/5">
                  <td className="py-1.5 pr-2 tabular-nums text-fg-muted">{r.rank}</td>
                  <td className="py-1.5 pr-2 font-medium">{r.name}</td>
                  <td className="py-1.5 pr-2">{r.team}</td>
                  {view === "weekly" && <td className="py-1.5 pr-2">{r.opp}</td>}
                  <td className="py-1.5 pr-2 text-right tabular-nums">{r.points.toFixed(1)}</td>
                  <td className="py-1.5 pl-3 text-warn-400">{r.note}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </>
      )}
      <p className="mt-8 text-xs text-fg-muted">
        Stats: nflverse (public NFL data). Scoring: half-PPR, 4-point passing TDs.{" "}
        <Link href="/" className="text-accent-400 hover:underline">Fantasy Draft Labs</Link>
      </p>
    </main>
  );
}
