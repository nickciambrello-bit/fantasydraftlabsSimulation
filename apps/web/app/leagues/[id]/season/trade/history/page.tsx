import { redirect, notFound } from "next/navigation";
import TradeNav from "../../trade-nav";
import { createClient } from "@/lib/supabase/server";
import { loadTradeHistory } from "@/lib/tradeHistory";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

// Every trade in the league over the last three seasons, with hindsight.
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
        Every completed trade in the last three seasons. &quot;Starter points&quot; are what the players each team got actually scored in that
        team&apos;s starting lineup after the trade, for the rest of that season. Traded picks show the player taken with them once the draft
        happened.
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
                  <p className="text-xs text-fg-subtle">Week {r.week}</p>
                  <div className="mt-2 grid gap-3 sm:grid-cols-2">
                    {r.sides.map((s) => (
                      <div key={s.rosterId}>
                        <p className="font-medium">
                          {s.team} got <span className="text-fg-subtle">({s.starterPoints} starter pts)</span>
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
                            </li>
                          ))}
                          {s.players.length + s.picks.length === 0 && <li>nothing</li>}
                        </ul>
                      </div>
                    ))}
                  </div>
                  {r.summary && <p className="mt-2 text-fg-muted">{r.summary}</p>}
                </li>
              ))}
          </ul>
        </section>
      ))}
    </main>
  );
}
