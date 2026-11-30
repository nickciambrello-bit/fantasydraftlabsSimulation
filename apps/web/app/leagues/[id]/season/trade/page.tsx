import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { evaluateTrade, type LeagueTeam, type SimWeek, type TeamOutlook } from "@fantasy-labs/engine";
import { createClient } from "@/lib/supabase/server";
import { buildManagerNameLookup, fetchSleeperLeague, fetchSleeperRosters, fetchSleeperUsers } from "@/lib/sleeper";
import {
  fetchMatchups,
  fetchNflState,
  fetchWeekProjections,
  projectedPoints,
  WILL_NOT_PLAY,
  type WeekProjection,
} from "@/lib/sleeperSeason";

export const dynamic = "force-dynamic";

const fmt = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const signed = (n: number) => `${n >= 0 ? "+" : ""}${fmt(n)}`;
const list = (v: string | string[] | undefined) => (Array.isArray(v) ? v : v ? v.split(",") : []).filter(Boolean);

export default async function TradePage({
  params,
  searchParams,
}: {
  params: { id: string };
  searchParams: { team?: string; with?: string; give?: string | string[]; get?: string | string[] };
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

  const [state, sleeperLeague, rosters, users] = await Promise.all([
    fetchNflState(),
    fetchSleeperLeague(league.sleeper_league_id),
    fetchSleeperRosters(league.sleeper_league_id),
    fetchSleeperUsers(league.sleeper_league_id),
  ]);
  const names = buildManagerNameLookup(users, rosters);
  const teamName = (rosterId: number) => names[rosterId]?.name ?? `Team ${rosterId}`;
  const settings = sleeperLeague.settings ?? {};
  const slots = sleeperLeague.roster_positions ?? [];
  const scoring = sleeperLeague.scoring_settings ?? {};
  const week = state.display_week || state.week;

  let myRosterId = Number(searchParams.team) || null;
  if (!myRosterId && league.sleeper_username) {
    const me = users.find((u) => u.display_name?.toLowerCase() === league.sleeper_username!.toLowerCase());
    myRosterId = rosters.find((r) => me && r.owner_id === me.user_id)?.roster_id ?? null;
  }
  const partnerId = Number(searchParams.with) || null;
  const base = `/leagues/${league.id}/season/trade`;

  const header = (
    <>
      <Link href={`/leagues/${league.id}/season`} className="text-sm text-white/50 hover:underline">
        &larr; Season tools
      </Link>
      <h1 className="mb-4 mt-3 text-xl font-semibold">Trade calculator</h1>
    </>
  );
  const picker = (label: string, selected: number | null, href: (id: number) => string, skip?: number | null) => (
    <div className="mb-5">
      <p className="mb-2 text-sm text-white/60">{label}</p>
      <div className="flex flex-wrap gap-2 text-xs">
        {rosters
          .filter((r) => r.roster_id !== skip)
          .map((r) => (
            <Link
              key={r.roster_id}
              href={href(r.roster_id)}
              className={`rounded-md px-2 py-1 ${r.roster_id === selected ? "bg-emerald-500/20 text-emerald-200" : "bg-white/5 text-white/60 hover:text-white"}`}
            >
              {teamName(r.roster_id)}
            </Link>
          ))}
      </div>
    </div>
  );

  const myRoster = rosters.find((r) => r.roster_id === myRosterId);
  if (!myRoster) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10">
        {header}
        {picker("Which team is yours?", null, (id) => `${base}?team=${id}`)}
      </main>
    );
  }
  const partner = rosters.find((r) => r.roster_id === partnerId && r.roster_id !== myRoster.roster_id);
  const partnerPicker = picker("Trade with", partner?.roster_id ?? null, (id) => `${base}?team=${myRoster.roster_id}&with=${id}`, myRoster.roster_id);
  if (!partner) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10">
        {header}
        {picker("Your team", myRoster.roster_id, (id) => `${base}?team=${id}`)}
        {partnerPicker}
      </main>
    );
  }

  // Remaining regular-season weeks (on the real schedule) and the playoff weeks.
  const playoffStart = settings.playoff_week_start || 15;
  const playoffTeams = settings.playoff_teams || 6;
  const rounds = Math.ceil(Math.log2(Math.max(2, playoffTeams)));
  const regularNumbers = Array.from({ length: Math.max(0, playoffStart - week) }, (_, i) => week + i);
  const playoffNumbers = Array.from({ length: rounds }, (_, i) => playoffStart + i).filter((w) => w >= week);
  const allNumbers = [...regularNumbers, ...playoffNumbers];

  const [projectionMaps, matchupLists] = await Promise.all([
    Promise.all(allNumbers.map((w) => fetchWeekProjections(state.season, w))),
    Promise.all(regularNumbers.map((w) => fetchMatchups(league.sleeper_league_id, w))),
  ]);
  const info = new Map<string, WeekProjection>();
  for (const map of projectionMaps) for (const [id, p] of map) if (!info.has(id)) info.set(id, p);
  const toWeek = (w: number, i: number, matchups: [string, string][]): SimWeek => ({
    week: w,
    matchups,
    projections: new Map(
      [...projectionMaps[i].values()].map((p) => [
        p.playerId,
        p.injuryStatus && WILL_NOT_PLAY.has(p.injuryStatus) ? 0 : projectedPoints(p.stats, scoring, p.position),
      ])
    ),
  });
  const regularWeeks = regularNumbers.map((w, i) => {
    const byMatchup = new Map<number, string[]>();
    for (const m of matchupLists[i]) {
      if (!m.matchup_id) continue;
      byMatchup.set(m.matchup_id, [...(byMatchup.get(m.matchup_id) ?? []), String(m.roster_id)]);
    }
    const pairs = [...byMatchup.values()].filter((p) => p.length === 2).map((p) => [p[0], p[1]] as [string, string]);
    return toWeek(w, i, pairs);
  });
  const playoffWeeks = playoffNumbers.map((w, j) => toWeek(w, regularNumbers.length + j, []));

  const teams: LeagueTeam[] = rosters.map((r) => {
    const reserve = new Set([...(r.reserve ?? []), ...(r.taxi ?? [])]);
    return {
      id: String(r.roster_id),
      players: (r.players ?? []).filter((id) => !reserve.has(id)).map((id) => ({ id, position: info.get(id)?.position ?? "?" })),
      wins: r.settings.wins ?? 0,
      losses: r.settings.losses ?? 0,
      ties: r.settings.ties ?? 0,
      pointsFor: (r.settings.fpts ?? 0) + (r.settings.fpts_decimal ?? 0) / 100,
    };
  });

  const ros = (id: string) => [...regularWeeks, ...playoffWeeks].reduce((s, w) => s + (w.projections.get(id) ?? 0), 0);
  const label = (id: string) => info.get(id)?.name ?? id;
  const sortByValue = (ids: string[]) => [...ids].sort((a, b) => ros(b) - ros(a));
  const myIds = sortByValue(teams.find((t) => t.id === String(myRoster.roster_id))!.players.map((p) => p.id));
  const theirIds = sortByValue(teams.find((t) => t.id === String(partner.roster_id))!.players.map((p) => p.id));
  const give = list(searchParams.give).filter((id) => myIds.includes(id));
  const get = list(searchParams.get).filter((id) => theirIds.includes(id));

  const evaluation =
    give.length + get.length > 0
      ? evaluateTrade(
          teams,
          { teamA: String(myRoster.roster_id), teamB: String(partner.roster_id), aGives: give, bGives: get },
          { slots, playoffTeams, regularWeeks, playoffWeeks, sims: 3000, seed: `${league.id}|${week}` }
        )
      : null;

  const playerBox = (title: string, name: string, ids: string[], chosen: string[]) => (
    <fieldset className="rounded-xl border border-white/10 bg-white/5 p-4">
      <legend className="px-1 text-sm text-white/60">{title}</legend>
      <ul className="space-y-1 text-sm">
        {ids.map((id) => (
          <li key={id}>
            <label className="flex cursor-pointer items-center gap-2">
              <input type="checkbox" name={name} value={id} defaultChecked={chosen.includes(id)} />
              <span className="flex-1">
                {label(id)} <span className="text-xs text-white/40">{info.get(id)?.position ?? ""} {info.get(id)?.team ?? ""}</span>
                {info.get(id)?.injuryStatus && <span className="ml-1 text-xs text-amber-300">{info.get(id)?.injuryStatus}</span>}
              </span>
              <span className="text-xs text-white/40">{fmt(ros(id))}</span>
            </label>
          </li>
        ))}
      </ul>
    </fieldset>
  );

  const deadline = settings.trade_deadline;
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      {header}
      {picker("Your team", myRoster.roster_id, (id) => `${base}?team=${id}&with=${partner.roster_id}`)}
      {partnerPicker}

      {deadline && week > deadline && (
        <p className="mb-4 rounded-md bg-amber-500/15 px-3 py-2 text-sm text-amber-200">
          Your league&apos;s trade deadline (week {deadline}) has passed, so this is a what-if.
        </p>
      )}

      {evaluation && <Result evaluation={evaluation} me={teamName(myRoster.roster_id)} them={teamName(partner.roster_id)} give={give.map(label)} get={get.map(label)} />}

      <form method="get" action={base} className="space-y-4">
        <input type="hidden" name="team" value={myRoster.roster_id} />
        <input type="hidden" name="with" value={partner.roster_id} />
        <div className="grid gap-4 sm:grid-cols-2">
          {playerBox("You give", "give", myIds, give)}
          {playerBox(`${teamName(partner.roster_id)} gives`, "get", theirIds, get)}
        </div>
        <button className="rounded-md bg-emerald-500 px-4 py-2 text-sm font-medium text-black hover:bg-emerald-400">Evaluate trade</button>
      </form>

      <p className="mt-6 text-xs text-white/40">
        Numbers next to players are projected points from week {week} through week {allNumbers[allNumbers.length - 1]} (Sleeper weekly
        projections in your league&apos;s scoring; Out, IR and suspended weeks count as 0). The calculator plays out the rest of the regular
        season on your real schedule and then the playoffs ({playoffTeams} teams, seeded by record then points, top seeds get byes), 3,000
        times with and without the trade. Every team starts its best projected lineup each week. If one side gets more players than it sends,
        it doesn&apos;t account for who they&apos;d have to drop.
      </p>
    </main>
  );
}

function Result({
  evaluation,
  me,
  them,
  give,
  get,
}: {
  evaluation: ReturnType<typeof evaluateTrade>;
  me: string;
  them: string;
  give: string[];
  get: string[];
}) {
  const row = (label: string, pick: (o: TeamOutlook) => number, unit: string) =>
    [evaluation.a, evaluation.b].map((side) => {
      const b = pick(side.before), a = pick(side.after);
      return { label, before: b, after: a, delta: a - b, unit };
    });
  const metrics = [
    row("Win the title", (o) => o.champPct, "%"),
    row("Make the playoffs", (o) => o.playoffPct, "%"),
    row("Starter points, rest of season", (o) => o.starterPoints, ""),
    row("Starter points, playoff weeks", (o) => o.playoffStarterPoints, ""),
  ];
  const myTitle = metrics[0][0];
  const verdict =
    Math.abs(myTitle.delta) < 0.5
      ? "barely changes your title odds"
      : myTitle.delta > 0
        ? `raises your title odds from ${fmt(myTitle.before)}% to ${fmt(myTitle.after)}%`
        : `lowers your title odds from ${fmt(myTitle.before)}% to ${fmt(myTitle.after)}%`;

  return (
    <section className="mb-6 rounded-xl border border-white/10 bg-white/5 p-5">
      <h2 className="text-lg font-medium">This trade {verdict}.</h2>
      <p className="mt-1 text-sm text-white/60">
        You give {give.join(", ") || "nothing"}. You get {get.join(", ") || "nothing"}.
      </p>
      <table className="mt-4 w-full text-sm">
        <thead className="text-xs text-white/40">
          <tr>
            <th className="py-1 text-left font-normal"></th>
            <th className="py-1 text-right font-normal">{me}</th>
            <th className="py-1 text-right font-normal">{them}</th>
          </tr>
        </thead>
        <tbody>
          {metrics.map((m) => (
            <tr key={m[0].label} className="border-t border-white/10">
              <td className="py-2 text-white/70">{m[0].label}</td>
              {m.map((c, i) => (
                <td key={i} className="py-2 text-right">
                  {fmt(c.before)}
                  {c.unit} &rarr; {fmt(c.after)}
                  {c.unit}{" "}
                  <span className={c.delta > 0.05 ? "text-emerald-300" : c.delta < -0.05 ? "text-rose-300" : "text-white/40"}>
                    ({signed(c.delta)})
                  </span>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}
