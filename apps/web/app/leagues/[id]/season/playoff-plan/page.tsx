import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { InjuryTag } from "@/components/injury-tag";
import { PlayerName } from "@/components/player-card";
import { buildManagerNameLookup, fetchSleeperRosters, fetchSleeperUsers } from "@/lib/sleeper";
import { buildPlayoffPlan } from "@/lib/lateSeason";
import { fetchSavedRules } from "@/lib/leagueRules";

export const dynamic = "force-dynamic";

const fmt = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const H3 = ({ children }: { children: React.ReactNode }) => (
  <h3 className="mb-2 text-xs font-medium uppercase tracking-wide text-fg-subtle">{children}</h3>
);

export default async function PlayoffPlanPage({ params, searchParams }: { params: { id: string }; searchParams: { team?: string } }) {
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

  const [rosters, users] = await Promise.all([fetchSleeperRosters(league.sleeper_league_id), fetchSleeperUsers(league.sleeper_league_id)]);
  const names = buildManagerNameLookup(users, rosters);
  let myRosterId = Number(searchParams.team) || null;
  if (!myRosterId && league.sleeper_username) {
    const me = users.find((u) => u.display_name?.toLowerCase() === league.sleeper_username!.toLowerCase());
    myRosterId = rosters.find((r) => me && r.owner_id === me.user_id)?.roster_id ?? null;
  }
  const base = `/leagues/${league.id}/season/playoff-plan`;
  const teamPicker = (
    <div className="mb-6 flex flex-wrap gap-2 text-xs">
      {rosters.map((r) => (
        <Link
          key={r.roster_id}
          href={`${base}?team=${r.roster_id}`}
          className={`rounded-md px-2 py-1 ${r.roster_id === myRosterId ? "bg-accent-500/20 text-accent-200" : "bg-white/5 text-fg-muted hover:text-white"}`}
        >
          {names[r.roster_id]?.name ?? `Team ${r.roster_id}`}
        </Link>
      ))}
    </div>
  );
  const header = <h1 className="mb-4 mt-3 text-xl font-semibold">Playoff waiver plan</h1>;
  if (!myRosterId) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10">
        {header}
        <p className="mb-3 text-sm text-fg-muted">Which team is yours?</p>
        {teamPicker}
      </main>
    );
  }

  const plan = await buildPlayoffPlan(league.sleeper_league_id, myRosterId, await fetchSavedRules(supabase, league.id));
  if (!plan.available) {
    return (
      <main className="mx-auto max-w-3xl px-4 py-10">
        {header}
        {teamPicker}
        <p className="text-sm text-fg-muted">{plan.message}</p>
      </main>
    );
  }
  const weeks = plan.playoffWeeks;

  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      {header}
      {teamPicker}

      <section className="mb-6 rounded-xl border border-white/10 bg-white/5 p-5 text-sm text-fg-muted">
        <p>
          Moves for the fantasy playoffs (weeks {weeks[0]}-{weeks[weeks.length - 1]}): who helps your lineup in those weeks, who to stream at
          DEF and K, backups for your running backs, and players worth taking so your likely playoff opponents can&apos;t.
          {plan.playoffPct !== null && ` Playoff chance: ${plan.playoffPct}%.`}
        </p>
        {plan.faabLeft !== null && (
          <p className="mt-2">
            FAAB left: <b>${plan.faabLeft}</b>.
            {plan.faabLeft === 0 && " A $0 bid still wins when nobody else bids, and anyone left after waivers clear can be added for free."}
          </p>
        )}
      </section>

      {plan.likelyOpponents.length > 0 && (
        <section className="mb-6">
          <H3>Who you&apos;re likely to play</H3>
          <table className="w-full text-sm">
            <thead>
              <tr className="text-left text-xs text-fg-subtle">
                <th className="py-1 font-normal">Team</th>
                {plan.likelyOpponents[0].byRound.map((r) => (
                  <th key={r.week} className="py-1 text-right font-normal">Week {r.week}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {plan.likelyOpponents.map((o) => (
                <tr key={o.team} className="border-t border-white/10">
                  <td className="py-2">{o.team}</td>
                  {o.byRound.map((r) => (
                    <td key={r.week} className="py-2 text-right text-fg-muted">{r.chancePct}%</td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      )}

      <section className="mb-6">
        <H3>Best pickups for the playoff weeks</H3>
        {plan.pickups.length === 0 ? (
          <p className="text-sm text-fg-muted">No free agent would crack your lineup in the playoff weeks.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {plan.pickups.map((p) => (
              <li key={p.player} className="rounded-lg bg-white/5 px-3 py-2">
                <b><PlayerName id={p.playerId} name={p.player} /></b> <span className="text-fg-subtle">{p.position} {p.nflTeam}</span>: +{fmt(p.pointsAddedInPlayoffs)} lineup points over the playoffs
                {p.drop && <span className="text-fg-subtle"> (drop {p.drop})</span>}
                <div className="mt-1 text-xs text-fg-subtle">
                  {p.byWeek.map((w) => `Wk ${w.week}${w.opponent ? ` vs ${w.opponent}` : ""}: ${fmt(w.projection)}`).join(" · ")}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {plan.streamers.map((s) => (
        <section key={s.position} className="mb-6">
          <H3>{s.position} by playoff week</H3>
          <table className="w-full text-sm">
            <tbody>
              {s.weeks.map((w) => (
                <tr key={w.week} className="border-t border-white/10 align-top">
                  <td className="w-16 py-2 text-fg-subtle">Wk {w.week}</td>
                  <td className="py-2 text-fg-muted">
                    Yours: {w.yours ? `${w.yours.player}${w.yours.opponent ? ` vs ${w.yours.opponent}` : ""} (${fmt(w.yours.projection)})` : "none"}
                  </td>
                  <td className="py-2">
                    {w.bestAvailable[0] ? (
                      <span className={w.upgrade >= 1 ? "text-good-300" : "text-fg-muted"}>
                        Best free agent: {w.bestAvailable[0].player}
                        {w.bestAvailable[0].opponent ? ` vs ${w.bestAvailable[0].opponent}` : ""} ({fmt(w.bestAvailable[0].projection)}
                        {w.upgrade >= 1 ? `, +${fmt(w.upgrade)}` : ""})
                      </span>
                    ) : (
                      <span className="text-fg-subtle">None available</span>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ))}

      <section className="mb-6">
        <H3>Handcuffs for your running backs</H3>
        {plan.handcuffs.length === 0 ? (
          <p className="text-sm text-fg-muted">No backups found behind your starting RBs (or you already have them).</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {plan.handcuffs.map((h) => (
              <li key={`${h.forYourRb}-${h.backup}`}>
                Behind <b><PlayerName id={h.starterId} name={h.forYourRb} /></b>: <PlayerName id={h.backupId} name={h.backup} /> <span className="text-fg-subtle">({h.nflTeam}, RB{h.depthChartSpot})</span>{" "}
                <span className={h.available ? "text-good-300" : "text-fg-subtle"}>{h.status}</span>
                <InjuryTag status={h.injuryStatus} />
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="mb-6">
        <H3>Blocking pickups</H3>
        {plan.blocks.length === 0 ? (
          <p className="text-sm text-fg-muted">No free agent would start for the teams you&apos;re likely to face.</p>
        ) : (
          <ul className="space-y-2 text-sm">
            {plan.blocks.map((b) => (
              <li key={b.player} className="rounded-lg bg-white/5 px-3 py-2">
                <b><PlayerName id={b.playerId} name={b.player} /></b> <span className="text-fg-subtle">{b.position} {b.nflTeam}</span>: takes about {fmt(b.expectedPointsDeniedToOpponents)} expected points away from
                your opponents
                {b.alsoHelpsYou > 0.05 && <span className="text-good-300"> and adds {fmt(b.alsoHelpsYou)} to your own lineup</span>}
                <div className="mt-1 text-xs text-fg-subtle">
                  {b.wouldHelp.map((h) => `${h.team}: +${fmt(h.pointsHeAddsToThemIfYouMeet)} if you meet (${h.chanceYouPlayThemPct}% chance)`).join(" · ")}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      <p className="text-xs text-fg-subtle">
        Playoff weeks use Sleeper&apos;s projections for those weeks in your league&apos;s scoring, which already account for the opponent.
        Pickups count points added to your best lineup in the playoff weeks only, after the cheapest drop. Handcuffs come from Sleeper&apos;s
        depth chart. Blocking weighs each team by the chance you actually play them in each round (2,000 simulated seasons with your
        league&apos;s seeding rules). Nothing here changes anything in Sleeper.
      </p>
    </main>
  );
}
