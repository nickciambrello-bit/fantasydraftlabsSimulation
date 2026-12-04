import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { scoreLedger } from "@/lib/ledger/score";
import { loadLedger, summarizeLedger, type ProbGrade } from "@/lib/ledger/report";
import { currentWeek, fetchNflState } from "@/lib/sleeperSeason";

export const dynamic = "force-dynamic";

const pct = (n: number | null | undefined) => (n === null || n === undefined ? "–" : `${Math.round(n * 100)}%`);
const pts = (n: number | null | undefined) => (n === null || n === undefined ? "–" : (Math.round(n * 10) / 10).toFixed(1));
const signed = (n: number | null | undefined) => (n === null || n === undefined ? "–" : `${n >= 0 ? "+" : ""}${pts(n)}`);

function Calibration({ grade, noun }: { grade: ProbGrade; noun: string }) {
  if (!grade.calls) return <p className="text-sm text-fg-subtle">Nothing graded yet.</p>;
  return (
    <>
      <p className="text-sm text-fg-muted">
        {grade.calls} {noun} graded. The side we favored won <b>{pct(grade.favoriteRight)}</b> of the time. Accuracy score{" "}
        <b>{grade.brier?.toFixed(3)}</b> (0 is perfect, 0.250 is a coin flip; lower is better).
      </p>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-fg-subtle">
            <tr>
              <th className="py-1 pr-3 font-medium">When we said</th>
              <th className="py-1 pr-3 font-medium">Calls</th>
              <th className="py-1 pr-3 font-medium">Average we said</th>
              <th className="py-1 font-medium">It happened</th>
            </tr>
          </thead>
          <tbody>
            {grade.calibration.map((r) => (
              <tr key={r.from} className="border-t border-white/5">
                <td className="py-1 pr-3">
                  {Math.round(r.from * 100)}–{Math.round(r.to * 100)}%
                </td>
                <td className="py-1 pr-3">{r.n}</td>
                <td className="py-1 pr-3">{pct(r.predicted)}</td>
                <td className="py-1">{pct(r.actual)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  );
}

export default async function TrackRecordPage({ params }: { params: { id: string } }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");

  const { data: league } = await supabase
    .from("leagues")
    .select("id, name, sleeper_league_id, season")
    .eq("id", params.id)
    .eq("user_id", user.id)
    .single();
  if (!league) notFound();

  const state = await fetchNflState();
  const season = Number(league.season || state.season);
  // Grade anything that has finished since the last scheduled run.
  const admin = createAdminClient();
  await scoreLedger(admin ?? supabase, { leagueIds: [league.sleeper_league_id], userId: admin ? undefined : user.id, limit: 1500 }).catch(() => null);
  const rows = await loadLedger(supabase, league.sleeper_league_id, season);
  const t = summarizeLedger(rows);
  const all = t.projections.find((r) => r.position === "All");

  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <Link href={`/leagues/${league.id}/season`} className="text-sm text-fg-subtle hover:underline">
        &larr; Season
      </Link>
      <h1 className="mb-1 mt-3 text-xl font-semibold">Track record: {season}</h1>
      <p className="mb-6 text-sm text-fg-muted">
        Every prediction the app and the Claude connector make is saved, then graded once the games are played. The grades below use the
        app&apos;s own weekly snapshot of every team in the league (saved before kickoff), so they don&apos;t depend on which pages anyone opened.
        Week {currentWeek(state)} is the current week.
      </p>

      {rows.length === 0 && (
        <p className="mb-6 rounded-md bg-warn-500/15 px-3 py-2 text-sm text-warn-200">
          No predictions saved yet. They start with the first scheduled snapshot (daily) or the next time you open Start/sit, Waivers or Trade.
        </p>
      )}

      <section className="mb-6 rounded-xl border border-white/10 bg-white/5 p-5">
        <h2 className="mb-2 text-lg font-medium">Matchup win chances</h2>
        <Calibration grade={t.matchups} noun="team-weeks" />
        {t.matchups.byWeek.length > 0 && (
          <p className="mt-3 text-xs text-fg-subtle">
            By week: {t.matchups.byWeek.map((w) => `wk ${w.week} ${pct(w.favoriteRight)}`).join(" · ")}
          </p>
        )}
      </section>

      <section className="mb-6 rounded-xl border border-white/10 bg-white/5 p-5">
        <h2 className="mb-2 text-lg font-medium">Player projections</h2>
        {all ? (
          <>
            <p className="text-sm text-fg-muted">
              {all.n} player-games graded. Average miss <b>{pts(all.mae)}</b> points; players scored <b>{signed(all.bias)}</b> points vs projection on
              average.
            </p>
            <div className="mt-3 overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-fg-subtle">
                  <tr>
                    <th className="py-1 pr-3 font-medium">Position</th>
                    <th className="py-1 pr-3 font-medium">Games</th>
                    <th className="py-1 pr-3 font-medium">Projected</th>
                    <th className="py-1 pr-3 font-medium">Scored</th>
                    <th className="py-1 font-medium">Average miss</th>
                  </tr>
                </thead>
                <tbody>
                  {t.projections.map((r) => (
                    <tr key={r.position} className="border-t border-white/5">
                      <td className="py-1 pr-3">{r.position}</td>
                      <td className="py-1 pr-3">{r.n}</td>
                      <td className="py-1 pr-3">{pts(r.projectedAvg)}</td>
                      <td className="py-1 pr-3">{pts(r.actualAvg)}</td>
                      <td className="py-1">{pts(r.mae)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : (
          <p className="text-sm text-fg-subtle">Nothing graded yet.</p>
        )}
      </section>

      <section className="mb-6 rounded-xl border border-white/10 bg-white/5 p-5">
        <h2 className="mb-2 text-lg font-medium">Start / sit</h2>
        {t.startSit.teamWeeks ? (
          <p className="text-sm text-fg-muted">
            {t.startSit.teamWeeks} team-weeks graded. In {t.startSit.differed} of them the manager started a different lineup from ours; ours scored more in{" "}
            {t.startSit.recommendedBetter} of those, by <b>{signed(t.startSit.avgGain)}</b> points per week on average.
            {t.startSit.followedWinRate !== null && <> Teams that started our lineup won {pct(t.startSit.followedWinRate)} of the time.</>}
          </p>
        ) : (
          <p className="text-sm text-fg-subtle">Nothing graded yet.</p>
        )}
      </section>

      <section className="mb-6 rounded-xl border border-white/10 bg-white/5 p-5">
        <h2 className="mb-2 text-lg font-medium">Waivers and FAAB</h2>
        <p className="text-sm text-fg-muted">
          {t.waivers.calls
            ? `${t.waivers.calls} suggested pickups graded: projected ${pts(t.waivers.projectedAvg)} points the next week, scored ${pts(t.waivers.actualAvg)}.`
            : "No suggested pickups graded yet."}{" "}
          {t.faab.claimed
            ? `${t.faab.claimed} suggested players were claimed. Our 50% bid would have won ${pct(t.faab.won50)} of them, the 75% bid ${pct(t.faab.won75)} and the 90% bid ${pct(t.faab.won90)}.`
            : "No FAAB suggestions graded yet."}
        </p>
      </section>

      <section className="mb-6 rounded-xl border border-white/10 bg-white/5 p-5">
        <h2 className="mb-2 text-lg font-medium">Playoff and title odds</h2>
        <p className="mb-2 text-sm text-fg-subtle">Graded once the playoff field and the champion are known.</p>
        <Calibration grade={t.playoffOdds} noun="playoff calls" />
        {t.titleOdds.calls > 0 && (
          <div className="mt-4">
            <Calibration grade={t.titleOdds} noun="title calls" />
          </div>
        )}
      </section>

      <p className="text-xs text-fg-subtle">
        Your own saved calls this season: {t.yourCalls.total} ({t.yourCalls.scored} graded). Waiting on games: {t.pending}. Trades are reviewed at the end of the
        season.
      </p>
    </main>
  );
}
