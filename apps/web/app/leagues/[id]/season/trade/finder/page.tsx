import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import AccuracyLink from "../../accuracy-link";
import TradeNav from "../../trade-nav";
import { createClient } from "@/lib/supabase/server";
import { fetchSavedRules } from "@/lib/leagueRules";
import { loadTradeSetup } from "@/lib/tradeSetup";
import { tradeQuery } from "@/lib/tradeTools";
import { compareHref } from "@/lib/compare";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const fmt = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const signed = (n: number) => `${n >= 0 ? "+" : ""}${fmt(n)}`;

// Trade finder: deals with every other team that both sides gain from, by
// this season's lineup points and next year's picks and keeper, each then
// checked with the full season simulation for title odds.
export default async function TradeFinderPage({ params, searchParams }: { params: { id: string }; searchParams: { team?: string } }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect("/login");
  const { data: league } = await supabase
    .from("leagues")
    .select("id, name, sleeper_league_id, sleeper_username")
    .eq("id", params.id)
    .eq("user_id", user.id)
    .single();
  if (!league) notFound();

  const savedRules = await fetchSavedRules(supabase, league.id);
  const setup = await loadTradeSetup(league.sleeper_league_id, savedRules, `${league.id}|finder`);
  const { model, teamName, describe, outlooks } = setup;
  let me = Number(searchParams.team) || null;
  if (!me && league.sleeper_username) {
    const u = model.users.find((x) => x.display_name?.toLowerCase() === league.sleeper_username!.toLowerCase());
    me = model.rosters.find((r) => u && r.owner_id === u.user_id)?.roster_id ?? null;
  }
  const base = `/leagues/${league.id}/season/trade/finder`;

  const header = (
    <>
      <AccuracyLink leagueId={league.id} />
      <h1 className="mt-3 text-xl font-semibold">Find trades</h1>
      <TradeNav leagueId={league.id} team={me} active="finder" />
    </>
  );
  if (!me) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10">
        {header}
        <p className="mb-2 text-sm text-fg-muted">Which team is yours?</p>
        <div className="flex flex-wrap gap-2 text-xs">
          {model.rosters.map((r) => (
            <Link key={r.roster_id} href={`${base}?team=${r.roster_id}`} className="rounded-md bg-white/5 px-2 py-1 text-fg-muted hover:text-fg">
              {teamName(r.roster_id)}
            </Link>
          ))}
        </div>
      </main>
    );
  }

  const ideas = setup.ideas(String(me), { limit: 6 });
  const myOdds = outlooks.get(String(me));
  const contender = (myOdds?.champPct ?? 0) >= 5;

  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      {header}
      <p className="mb-5 text-sm text-fg-muted">
        {teamName(me)}:{" "}
        {model.inSeason
          ? `${fmt(myOdds?.champPct ?? 0)}% to win the title, so ${contender ? "these lean toward helping you now" : "these lean toward next year's picks and keeper"}.`
          : "the season is over, so these are judged on next year's picks and keepers."}{" "}
        Every deal here should look good to both managers: each side gains on starter points this season plus next year&apos;s picks and keeper
        at your league&apos;s going rate. Teams out of the race count this season&apos;s points at a quarter.
      </p>

      {ideas.length === 0 ? (
        <p className="rounded-xl border border-white/10 bg-white/5 p-5 text-sm text-fg-muted">
          No deal found that clearly helps both sides right now. That usually means rosters are balanced; check again after injuries or byes shake things up.
        </p>
      ) : (
        <ol className="space-y-3">
          {ideas.map((idea, i) => {
            const d = describe(idea.trade);
            const partner = idea.trade.teamB;
            const odds = idea.odds;
            return (
              <li key={i} className="rounded-xl border border-white/10 bg-white/5 p-4 text-sm">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <h2 className="font-medium">With {teamName(partner)}</h2>
                  <span className="flex flex-wrap gap-3">
                    {idea.trade.aGives.length + idea.trade.bGives.length >= 2 && (
                      <Link href={compareHref(league.id, [...idea.trade.aGives, ...idea.trade.bGives], me)} className="text-accent-300 hover:underline">
                        Compare players
                      </Link>
                    )}
                    <Link href={`/leagues/${league.id}/season/trade?${tradeQuery(idea.trade)}`} className="text-accent-300 hover:underline">
                      Open in calculator
                    </Link>
                  </span>
                </div>
                <p className="mt-1">
                  You give <b>{d.youGive.join(", ") || "nothing"}</b>. You get <b>{d.youGet.join(", ") || "nothing"}</b>.
                </p>
                <p className="mt-1 text-fg-muted">
                  Worth to you {signed(idea.worth.a.worth)} ({signed(idea.worth.a.now)} starter points, {signed(idea.worth.a.future)} next year). Worth to them{" "}
                  {signed(idea.worth.b.worth)} ({signed(idea.worth.b.now)} starter points, {signed(idea.worth.b.future)} next year).
                </p>
                {odds && (
                  <p className="mt-1 text-fg-muted">
                    Title odds: you {fmt(odds.a.before.champPct)}% &rarr; {fmt(odds.a.after.champPct)}%, them {fmt(odds.b.before.champPct)}% &rarr;{" "}
                    {fmt(odds.b.after.champPct)}%.
                  </p>
                )}
                {(idea.worth.a.dropped.length > 0 || idea.worth.b.dropped.length > 0) && (
                  <p className="mt-1 text-xs text-fg-subtle">
                    Drops to fit rosters:{" "}
                    {[...idea.worth.a.dropped.map((id) => `you drop ${setup.playerName(id)}`), ...idea.worth.b.dropped.map((id) => `they drop ${setup.playerName(id)}`)].join(", ")}.
                  </p>
                )}
              </li>
            );
          })}
        </ol>
      )}
      <p className="mt-6 text-xs text-fg-subtle">
        How it works: it tries 1-for-1, 2-for-1 and 1-for-2 swaps among each team&apos;s top 10 players, and your picks for the best players on teams
        out of the race (or your players for a contender&apos;s picks), about 5,000 deals in all. Each is scored on projected starting lineups for the
        rest of the season (after roster drops) and next year&apos;s pick and keeper value, and the best few are run through 1,200 simulated
        seasons for title odds. It doesn&apos;t know a manager&apos;s personal taste, so treat these as conversation starters.
      </p>
    </main>
  );
}
