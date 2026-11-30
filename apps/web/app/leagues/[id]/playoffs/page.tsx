import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { playoffRace } from "@fantasy-labs/engine";
import { createClient } from "@/lib/supabase/server";
import { loadSeasonModel } from "@/lib/seasonModel";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const pct = (p: number) => (p >= 99.95 ? "100%" : p > 0 && p < 0.5 ? "<1%" : `${Math.round(p)}%`);
const ordinal = (n: number) => {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
};

// Playoff race on the simulation engine: every team's playoff, seed and title
// odds from Sleeper projections and the real schedule, plus what each game
// this week means for you.
export default async function PlayoffsPage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { team?: string; rule?: string };
}) {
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

  const model = await loadSeasonModel(league.sleeper_league_id, `${league.id}|race`);
  const { rosters, users, names, teams } = model;
  const playoffTeams = model.simOptions.playoffTeams;
  const rule = searchParams.rule === "record" ? "record" : "points";
  const wildcards = rule === "points" ? 1 : 0;
  const race = playoffRace(teams, { ...model.simOptions, pointsWildcards: wildcards, sims: 5000 });

  let myId = searchParams.team ?? null;
  if (!myId && league.sleeper_username) {
    const me = users.find((u) => u.display_name?.toLowerCase() === league.sleeper_username!.toLowerCase());
    const r = rosters.find((x) => me && x.owner_id === me.user_id);
    myId = r ? String(r.roster_id) : null;
  }
  const name = (id: string) => names[Number(id)]?.name ?? `Team ${id}`;
  const outlook = new Map(race.outlooks.map((o) => [o.id, o]));

  // Current seeding with the same rule.
  const byRecord = [...teams].sort((a, b) => b.wins + b.ties / 2 - (a.wins + a.ties / 2) || b.pointsFor - a.pointsFor);
  const recordSeeds = byRecord.slice(0, playoffTeams - wildcards);
  const wild = byRecord
    .slice(playoffTeams - wildcards)
    .sort((a, b) => b.pointsFor - a.pointsFor)
    .slice(0, wildcards);
  const seeded = [...recordSeeds, ...wild];
  const currentSeed = new Map(seeded.map((t, i) => [t.id, i + 1]));
  const rows = [...seeded, ...byRecord.filter((t) => !currentSeed.has(t.id))];

  const me = myId ? outlook.get(myId) : undefined;
  const myGame = myId ? race.games.find((g) => g.a === myId || g.b === myId) : undefined;
  const swings = myId
    ? race.games
        .filter((g) => g !== myGame)
        .map((g) => {
          const diff = g.ifA[myId!] - g.ifB[myId!];
          const rootA = diff >= 0;
          return { g, rootFor: rootA ? g.a : g.b, over: rootA ? g.b : g.a, good: rootA ? g.ifA[myId!] : g.ifB[myId!], bad: rootA ? g.ifB[myId!] : g.ifA[myId!], size: Math.abs(diff) };
        })
        .filter((s) => s.size >= 0.5 && Number.isFinite(s.size))
        .sort((a, b) => b.size - a.size)
    : [];
  const myWin = myGame ? (myGame.a === myId ? myGame.aWin : 1 - myGame.aWin) : 0;
  const ifWin = myGame ? (myGame.a === myId ? myGame.ifA[myId!] : myGame.ifB[myId!]) : 0;
  const ifLose = myGame ? (myGame.a === myId ? myGame.ifB[myId!] : myGame.ifA[myId!]) : 0;
  const base = `/leagues/${league.id}/playoffs`;
  const link = (q: Record<string, string | null>) => {
    const p = new URLSearchParams();
    const team = q.team !== undefined ? q.team : myId;
    if (team) p.set("team", team);
    if ((q.rule ?? rule) === "record") p.set("rule", "record");
    const s = p.toString();
    return s ? `${base}?${s}` : base;
  };
  const week = race.games[0]?.week;

  return (
    <main className="mx-auto max-w-5xl px-4 py-10">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <p className="text-xs uppercase tracking-wide text-white/40">Playoffs</p>
          <h1 className="text-xl font-semibold">{league.name}: playoff race</h1>
        </div>
        <div className="flex gap-2 text-xs">
          <Link href={link({ rule: "points" })} className={`rounded-md px-2 py-1 ${rule === "points" ? "bg-emerald-500/20 text-emerald-200" : "bg-white/5 text-white/60"}`}>
            Last spot by points
          </Link>
          <Link href={link({ rule: "record" })} className={`rounded-md px-2 py-1 ${rule === "record" ? "bg-emerald-500/20 text-emerald-200" : "bg-white/5 text-white/60"}`}>
            All by record
          </Link>
          <Link href={`${base}/classic`} className="rounded-md bg-white/5 px-2 py-1 text-white/60 hover:text-white">
            Classic tracker
          </Link>
        </div>
      </div>
      <p className="mb-6 mt-2 text-sm text-white/60">
        {playoffTeams} teams make it.{" "}
        {rule === "points"
          ? `Seeds 1-${playoffTeams - 1} by record (points break ties), and the ${ordinal(playoffTeams)} seed goes to the most points among everyone else.`
          : "Every seed by record, points break ties."}{" "}
        Odds come from 5,000 simulated seasons using Sleeper&apos;s projections for every lineup and the real schedule.
      </p>

      {!model.inSeason && <p className="mb-6 rounded-lg border border-white/10 bg-white/5 p-4 text-sm text-white/60">The season is over, so these are the final standings.</p>}

      {me && myId && (
        <section className="mb-6 rounded-xl border border-emerald-500/30 bg-emerald-500/5 p-4">
          <p className="text-xs uppercase tracking-wide text-emerald-300/80">What {name(myId)} needs</p>
          <p className="mt-1 text-lg font-semibold">
            {pct(me.playoffPct)} to make the playoffs{me.champPct >= 0.5 ? `, ${pct(me.champPct)} to win it all` : ""}
          </p>
          {myGame && (
            <p className="mt-1 text-sm text-white/80">
              Week {week} vs {name(myGame.a === myId ? myGame.b : myGame.a)}: you win {pct(myWin * 100)} of the time. A win puts you at {pct(ifWin)}, a loss at{" "}
              {pct(ifLose)}.
            </p>
          )}
          {swings.length > 0 && (
            <div className="mt-3">
              <p className="text-xs uppercase tracking-wide text-white/40">Root for</p>
              <ul className="mt-1 space-y-1 text-sm">
                {swings.slice(0, 5).map((s) => (
                  <li key={`${s.g.a}-${s.g.b}`}>
                    <b>{name(s.rootFor)}</b> over {name(s.over)}: {pct(s.good)} vs {pct(s.bad)} for you
                  </li>
                ))}
              </ul>
            </div>
          )}
        </section>
      )}

      <section className="mb-6 overflow-x-auto rounded-xl border border-white/10 bg-white/5 p-4">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-white/40">
            <tr>
              <th className="w-10 py-1">Seed</th>
              <th>Team</th>
              <th className="text-right">Record</th>
              <th className="hidden text-right sm:table-cell">Points</th>
              <th className="hidden text-right sm:table-cell">Proj. wins</th>
              <th className="text-right">Playoffs</th>
              <th className="hidden text-right sm:table-cell">Likely seed</th>
              <th className="text-right">Title</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((t) => {
              const o = outlook.get(t.id)!;
              const best = o.seedOdds.reduce((b, p, i) => (p > o.seedOdds[b] ? i : b), 0);
              const seed = currentSeed.get(t.id);
              const cut = seed === playoffTeams;
              return (
                <tr key={t.id} className={`border-t ${cut ? "border-b-2 border-b-white/30" : ""} border-white/10 ${t.id === myId ? "text-emerald-200" : ""}`}>
                  <td className="py-1.5 text-white/50">
                    {seed ?? "-"}
                    {seed && seed > playoffTeams - wildcards && <span className="ml-1 text-[10px] text-amber-300">PTS</span>}
                  </td>
                  <td>
                    <Link href={link({ team: t.id })} className="hover:underline">
                      {name(t.id)}
                    </Link>
                    {o.playoffPct >= 99.95 && <span className="ml-2 text-[10px] text-emerald-300">IN EVERY SIM</span>}
                    {o.playoffPct === 0 && <span className="ml-2 text-[10px] text-white/40">OUT IN EVERY SIM</span>}
                  </td>
                  <td className="text-right">
                    {t.wins}-{t.losses}
                    {t.ties ? `-${t.ties}` : ""}
                  </td>
                  <td className="hidden text-right sm:table-cell">{t.pointsFor.toFixed(1)}</td>
                  <td className="hidden text-right sm:table-cell">{o.meanWins.toFixed(1)}</td>
                  <td className="text-right font-medium">{pct(o.playoffPct)}</td>
                  <td className="hidden text-right text-white/60 sm:table-cell">{o.playoffPct > 0 ? `${ordinal(best + 1)} (${pct(o.seedOdds[best] * 100)})` : "-"}</td>
                  <td className="text-right">{pct(o.champPct)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
        <p className="mt-2 text-xs text-white/40">Click a team to see its paths. The line marks the current playoff cut.</p>
      </section>

      {race.games.length > 0 && (
        <section className="rounded-xl border border-white/10 bg-white/5 p-4">
          <h2 className="mb-2 text-sm font-medium">Week {week} games</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            {race.games.map((g) => {
              // The team whose playoff odds swing most on this game.
              const swing = [...teams]
                .map((t) => ({ id: t.id, d: Math.abs(g.ifA[t.id] - g.ifB[t.id]) }))
                .filter((x) => Number.isFinite(x.d))
                .sort((a, b) => b.d - a.d)[0];
              return (
                <div key={`${g.a}-${g.b}`} className="rounded-lg border border-white/10 bg-black/20 p-3 text-sm">
                  <div className="flex justify-between">
                    <span>{name(g.a)}</span>
                    <b>{pct(g.aWin * 100)}</b>
                  </div>
                  <div className="flex justify-between">
                    <span>{name(g.b)}</span>
                    <b>{pct((1 - g.aWin) * 100)}</b>
                  </div>
                  {swing && swing.d >= 1 && (
                    <p className="mt-1 text-xs text-white/50">
                      Biggest stake: {name(swing.id)} ({pct(g.ifA[swing.id])} if {name(g.a)} wins, {pct(g.ifB[swing.id])} if {name(g.b)} wins)
                    </p>
                  )}
                </div>
              );
            })}
          </div>
        </section>
      )}
    </main>
  );
}
