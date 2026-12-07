// Our own rankings table (weekly and draft, by position), shared by the public /expert-rankings page and the
// signed-in Rankings page, so both always show the same list. Ours only: see lib/expertRankings.ts.
import Link from "next/link";
import { ourProjections } from "@fantasy-labs/engine/our-projections";
import { RANK_POSITIONS, applyLiveStatus, draftList, type RankList, type RankPosition, type RankView, weeklyList } from "@/lib/expertRankings";
import { fetchLiveStatus } from "@/lib/liveStatus";

const fmtDate = (iso: string) =>
  new Date(iso).toLocaleString("en-US", { timeZone: "America/New_York", dateStyle: "medium", timeStyle: "short" }) + " ET";

/** `href(view, pos)` builds the link for each tab, so each page keeps its own URL (and any other query params). */
export async function OurRankings({ view, pos, href }: { view: RankView; pos: RankPosition; href: (view: RankView, pos: RankPosition) => string }) {
  const weekly = weeklyList(ourProjections, pos);
  let list: RankList | null = view === "weekly" ? weekly : draftList(ourProjections, pos);
  if (list && view === "weekly" && list.week) {
    list = applyLiveStatus(list, await fetchLiveStatus(list.season, list.week), new Date().toISOString());
  }
  const tab = (v: RankView, p: RankPosition, label: string, active: boolean) => (
    <Link
      key={v + p}
      href={href(v, p)}
      scroll={false}
      className={`rounded-md px-3 py-1.5 text-sm ${active ? "bg-accent-500 font-medium text-black" : "bg-white/5 text-fg hover:bg-white/10"}`}
    >
      {label}
    </Link>
  );
  return (
    <>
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
            {list.inactivesCheckedAt ? ` Injury status checked live ${fmtDate(list.inactivesCheckedAt)}.` : ""} Download:{" "}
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
    </>
  );
}
