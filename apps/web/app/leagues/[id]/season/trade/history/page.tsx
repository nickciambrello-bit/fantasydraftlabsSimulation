import { redirect, notFound } from "next/navigation";
import TradeNav from "../../trade-nav";
import { createClient } from "@/lib/supabase/server";
import { loadTradeHistory, type Grade, type HistoryTradeRow } from "@/lib/tradeHistory";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const GRADE_STYLE: Record<Grade, string> = {
  A: "border-good/40 bg-good/15 text-good",
  B: "border-good/30 bg-good/10 text-good",
  C: "border-white/15 bg-white/5 text-fg-muted",
  D: "border-bad/30 bg-bad/10 text-bad",
  F: "border-bad/40 bg-bad/15 text-bad",
};

function GradeBadge({ grade }: { grade: Grade | null }) {
  if (!grade) return <span className="rounded border border-white/15 px-1.5 py-0.5 text-xs text-fg-subtle">too early</span>;
  return <span className={`rounded border px-1.5 py-0.5 text-xs font-semibold ${GRADE_STYLE[grade]}`}>{grade}</span>;
}

/** First side's share of the value, week by week since the trade (50% = even). */
function ShareChart({ row }: { row: HistoryTradeRow }) {
  const pts = row.timeline;
  if (pts.length < 2 || row.sides.length !== 2) return null;
  const W = 280;
  const H = 56;
  const x = (i: number) => (i / (pts.length - 1)) * W;
  const y = (share: number) => H - (Math.max(0, Math.min(100, share)) / 100) * H;
  const d = pts.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.shares[0]).toFixed(1)}`).join(" ");
  const first = pts[0];
  const last = pts[pts.length - 1];
  return (
    <figure className="mt-3">
      <svg viewBox={`0 0 ${W} ${H}`} className="h-14 w-full max-w-sm" role="img" aria-label={`${row.sides[0].team}'s share of the value since the trade`}>
        <line x1={0} x2={W} y1={H / 2} y2={H / 2} className="stroke-white/20" strokeDasharray="3 3" />
        <path d={d} fill="none" className="stroke-accent" strokeWidth={2} />
      </svg>
      <figcaption className="text-xs text-fg-subtle">
        {row.sides[0].team}&apos;s share of the value, {first.season} wk {first.week} to {last.season} wk {last.week}. Above the dotted line = ahead.
      </figcaption>
    </figure>
  );
}

// Every trade in the league over the last three seasons, graded as of now.
export default async function TradeHistoryPage({ params, searchParams }: { params: { id: string }; searchParams: { team?: string } }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: league } = await supabase.from("leagues").select("id, name, sleeper_league_id").eq("id", params.id).eq("user_id", user.id).single();
  if (!league) notFound();

  const rows = await loadTradeHistory(league.sleeper_league_id, 3);
  const seasons = [...new Set(rows.map((r) => r.season))];

  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <h1 className="mt-3 text-xl font-semibold">League trade history</h1>
      <TradeNav leagueId={league.id} team={searchParams.team} active="history" />
      <p className="mb-5 text-sm text-fg-muted">
        Every completed trade in the last three seasons, re-graded every week. A team&apos;s <strong>score</strong> is what it has gotten out of the
        trade so far: points the players it got scored in its starting lineup since the trade (this season and later ones, so keepers keep
        counting), plus its traded picks, plus the games the trade swung (each week we re-score the matchup without the trade: a regular-season
        win it added counts 25 points, a playoff win on the way to the title 50). A team that missed the playoffs that season was selling, so
        its points from the trade that season count a quarter. A pick counts at what a pick in that round is typically worth in this league until it&apos;s used,
        then as the points the player taken with it scores. Grades compare each team&apos;s share with an even split: A = way ahead, C = about
        even, F = way behind.
      </p>
      {rows.length === 0 && <p className="rounded-xl border border-white/10 bg-white/5 p-5 text-sm text-fg-muted">No trades found in the last three seasons.</p>}
      {seasons.map((season) => (
        <section key={season} className="mb-6">
          <h2 className="mb-2 font-display text-lg font-semibold">{season}</h2>
          <ul className="space-y-3">
            {rows
              .filter((r) => r.season === season)
              .map((r, i) => (
                <li key={i} className="rounded-xl border border-white/10 bg-white/5 p-4 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <p className="text-xs text-fg-subtle">Week {r.week}</p>
                    <p className="text-xs text-fg-muted">
                      Score: <span className="font-medium text-fg">{r.score}</span>
                    </p>
                  </div>
                  <div className="mt-2 grid gap-3 sm:grid-cols-2">
                    {r.sides.map((s) => (
                      <div key={s.rosterId}>
                        <p className="flex items-center gap-2 font-medium">
                          <GradeBadge grade={s.grade} /> {s.team} got <span className="text-xs font-normal text-fg-subtle">{Math.round(s.value)} pts · {Math.round(s.share)}%</span>
                        </p>
                        <ul className="mt-1 space-y-0.5 text-fg-muted">
                          {s.players.map((p) => (
                            <li key={p.id}>
                              {p.name} <span className="text-xs text-fg-subtle">{p.position}</span>
                              <span className="ml-1 text-xs text-fg-subtle">{p.starterPoints} pts</span>
                            </li>
                          ))}
                          {s.picks.map((p, j) => (
                            <li key={j}>
                              {p.season} round {p.round} pick <span className="text-xs text-fg-subtle">({p.fromTeam}&apos;s)</span>
                              {p.became && <span className="ml-1 text-xs text-fg-subtle">became {p.became}</span>}
                              <span className="ml-1 text-xs text-fg-subtle">
                                {Math.round(p.value)} pts{p.estimated ? (p.became ? " incl. expected rest of season" : " (typical for the round)") : ""}
                              </span>
                            </li>
                          ))}
                          {s.players.length + s.picks.length === 0 && <li>nothing</li>}
                        </ul>
                        {(s.winsAdded !== 0 || s.playoffWinsAdded !== 0 || s.context.length > 0) && (
                          <p className="mt-1 text-xs text-fg-subtle">
                            {[
                              s.winsAdded !== 0 && `${s.winsAdded > 0 ? "+" : ""}${s.winsAdded} regular-season win${Math.abs(s.winsAdded) === 1 ? "" : "s"}`,
                              s.playoffWinsAdded !== 0 && `${s.playoffWinsAdded > 0 ? "+" : ""}${s.playoffWinsAdded} playoff win${Math.abs(s.playoffWinsAdded) === 1 ? "" : "s"}`,
                              s.titleSwing > 0 && "won it the title",
                              s.titleSwing < 0 && "cost it the title",
                              ...s.context,
                            ]
                              .filter(Boolean)
                              .join(" · ")}
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                  {r.summary && <p className="mt-2 text-fg-muted">{r.summary}</p>}
                  {r.checkpoints.length > 1 && (
                    <p className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs text-fg-subtle">
                      {r.checkpoints.map((c) => (
                        <span key={c.label}>
                          {c.label}:{" "}
                          {r.sides.map((s, k) => (
                            <span key={s.rosterId}>
                              {k > 0 && " / "}
                              {c.grades[k] ?? "–"}
                            </span>
                          ))}
                        </span>
                      ))}
                    </p>
                  )}
                  <ShareChart row={r} />
                </li>
              ))}
          </ul>
        </section>
      ))}
    </main>
  );
}
