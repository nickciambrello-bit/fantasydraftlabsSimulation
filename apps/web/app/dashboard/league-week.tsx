import { Suspense } from "react";
import Link from "next/link";
import { createClient } from "@/lib/supabase/server";
import { loadHomeWeek, type HomeWeek } from "@/lib/homeWeek";
import { fetchSavedRules } from "@/lib/leagueRules";
import { loadBanter } from "@/lib/banter/load";
import { injuryShort, injurySeverity } from "@/lib/injuries";
import { PlayerCardProvider, PlayerName } from "@/components/player-card";

type League = { id: string; sleeper_league_id: string; name: string; season: number | string; sleeper_username: string | null };

const fmt = (n: number) => n.toFixed(1);
const signed = (n: number) => `${n >= 0 ? "+" : ""}${fmt(n)}`;

// One league's week at a glance: the four things worth checking before
// kickoff, each opening the tab with the full answer.
export async function LeagueWeek({ league }: { league: League }) {
  const supabase = createClient();
  let week: HomeWeek | null = null;
  try {
    week = await loadHomeWeek(league, await fetchSavedRules(supabase, league.id));
  } catch {
    week = null;
  }
  const base = `/leagues/${league.id}`;
  const team = week?.kind === "in-season" ? `?team=${week.rosterId}` : "";

  return (
    <PlayerCardProvider leagueId={league.id}>
      <section className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 sm:p-5">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-accent-400/25 to-brand2-400/20 font-display text-lg font-bold text-accent-100">
            {league.name.slice(0, 1).toUpperCase()}
          </span>
          <div className="min-w-0 flex-1">
            <Link href={base} className="font-display text-lg font-semibold hover:text-accent-200">
              {league.name}
            </Link>
            <p className="text-xs text-fg-subtle">
              {week?.kind === "in-season"
                ? `${week.inPlayoffs ? "Playoffs" : "Week"} ${week.inPlayoffs ? `· week ${week.week}` : week.week} · ${week.team}`
                : `Sleeper league · ${league.season}`}
            </p>
          </div>
          <nav aria-label={`${league.name} sections`} className="flex flex-wrap gap-1.5 text-xs">
            {[
              ["Draft", base],
              ["Season", `${base}/season/start-sit${team}`],
              ["Playoffs", `${base}/playoffs`],
              ["Trash talk", `${base}/trash-talk`],
            ].map(([label, href]) => (
              <Link
                key={label}
                href={href}
                className="rounded-md border border-white/10 bg-white/[0.04] px-2.5 py-1 text-fg-muted transition hover:border-accent-400/50 hover:text-accent-200"
              >
                {label}
              </Link>
            ))}
          </nav>
        </div>

        {week === null ? (
          <p className="mt-4 rounded-lg bg-white/[0.04] px-4 py-3 text-sm text-fg-muted">
            Couldn&apos;t reach Sleeper for this week&apos;s numbers. The tabs above still work; try again in a minute.
          </p>
        ) : week.kind === "offseason" ? (
          <Offseason base={base} status={week.status} />
        ) : week.kind === "pick-team" ? (
          <p className="mt-4 rounded-lg bg-white/[0.04] px-4 py-3 text-sm text-fg-muted">
            We don&apos;t know which team is yours yet.{" "}
            <Link href={`${base}/season/start-sit`} className="text-accent-300 hover:underline">
              Pick it on Lineup
            </Link>{" "}
            to see your matchup, pickups and playoff odds here.
          </p>
        ) : (
          <InSeason base={base} team={team} w={week} />
        )}

        {week?.kind === "in-season" && (
          <Suspense fallback={null}>
            <CardOfTheWeek sleeperLeagueId={league.sleeper_league_id} href={`${base}/trash-talk`} />
          </Suspense>
        )}
      </section>
    </PlayerCardProvider>
  );
}

function Tile({ href, label, children, cta }: { href: string; label: string; children: React.ReactNode; cta: string }) {
  return (
    <div className="group relative flex min-w-0 flex-col rounded-xl border border-white/[0.08] bg-ink-900/40 p-3 transition sm:p-4 hover:border-accent-400/40">
      <p className="text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">{label}</p>
      <div className="mt-2 flex-1">{children}</div>
      <Link href={href} className="mt-3 text-xs font-medium text-accent-300 after:absolute after:inset-0 after:rounded-xl after:content-['']">
        {cta} &rarr;
      </Link>
    </div>
  );
}

function InSeason({ base, team, w }: { base: string; team: string; w: Extract<HomeWeek, { kind: "in-season" }> }) {
  return (
    <div className="mt-4 grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
      <Tile href={`${base}/season/start-sit${team}`} label="Matchup" cta="Lineup">
        {w.matchup ? (
          <>
            <p className="font-display text-2xl font-semibold tabular-nums sm:text-3xl">{fmt(w.matchup.winPct)}%</p>
            <p className="text-sm text-fg-muted">to beat {w.matchup.opponent}</p>
            <p className="mt-1 text-xs text-fg-subtle">
              You {fmt(w.matchup.myPoints)} vs {fmt(w.matchup.oppPoints)} projected
            </p>
          </>
        ) : (
          <p className="text-sm text-fg-muted">No game this week (bye, or you&apos;re out of the bracket).</p>
        )}
      </Tile>

      <Tile href={`${base}/season/start-sit${team}`} label="Lineup" cta="Set lineup">
        {w.lineup?.sleeperDiffers ? (
          <>
            <p className="font-display text-lg font-semibold sm:text-xl">Update Sleeper</p>
            <p className="mt-1 rounded-md bg-warn-500/15 px-2 py-1 text-xs text-warn-200">Your Sleeper lineup isn&apos;t the one we&apos;d start</p>
          </>
        ) : w.lineup && w.lineup.changes > 0 ? (
          <>
            <p className="font-display text-lg font-semibold sm:text-xl">
              {w.lineup.changes} change{w.lineup.changes === 1 ? "" : "s"}
            </p>
            <p className="text-sm text-good-300">{signed(w.lineup.gain)}% win chance</p>
          </>
        ) : (
          <p className="font-display text-lg font-semibold sm:text-xl">{w.lineup ? "You're set" : "Nothing to set"}</p>
        )}
        {w.hurt.length > 0 && (
          <ul className="relative z-10 mt-2 space-y-0.5 text-xs text-fg-muted">
            {w.hurt.slice(0, 3).map((p) => (
              <li key={p.id}>
                <span className={`mr-1 rounded px-1 text-[10px] font-medium ${injurySeverity(p.status) === "questionable" ? "bg-warn-500/15 text-warn-300" : "bg-bad-500/20 text-bad-300"}`}>
                  {injuryShort(p.status)}
                </span>
                <PlayerName id={p.id} name={p.name} />
              </li>
            ))}
          </ul>
        )}
      </Tile>

      <Tile href={`${base}/season/waivers${team}`} label="Top pickup" cta="Waivers">
        {w.pickup && w.pickup.points > 0 ? (
          <>
            <p className="relative z-10 font-display text-lg font-semibold sm:text-xl">
              <PlayerName id={w.pickup.id} name={w.pickup.name} /> <span className="text-sm font-normal text-fg-subtle">{w.pickup.position}</span>
            </p>
            <p className="text-sm text-good-300">+{fmt(w.pickup.points)} pts next {w.pickup.weeks} wk</p>
            {w.pickup.drop && <p className="mt-1 text-xs text-fg-subtle">Drop {w.pickup.drop}</p>}
          </>
        ) : (
          <p className="text-sm text-fg-muted">No free agent beats your roster right now.</p>
        )}
      </Tile>

      <Tile href={w.inPlayoffs ? `${base}/playoffs` : `${base}/season/playoff-plan${team}`} label="Playoff race" cta={w.inPlayoffs ? "Bracket" : "Playoff plan"}>
        {w.race ? (
          <div className="flex gap-4 sm:gap-5">
            <div>
              <p className="font-display text-2xl font-semibold tabular-nums sm:text-3xl">{w.race.playoffPct}%</p>
              <p className="text-xs text-fg-subtle">make playoffs</p>
            </div>
            <div>
              <p className="font-display text-2xl font-semibold tabular-nums sm:text-3xl">{w.race.champPct}%</p>
              <p className="text-xs text-fg-subtle">win title</p>
            </div>
          </div>
        ) : (
          <p className="text-sm text-fg-muted">Playoffs are over for this season.</p>
        )}
      </Tile>
    </div>
  );
}

function Offseason({ base, status }: { base: string; status: string | null }) {
  const drafting = status === "pre_draft" || status === "drafting";
  const items = [
    ["Keepers", `${base}/keepers`, "Every team's best keeper, priced against the pick it costs."],
    ["Draft plan", `${base}/simulate`, "A pick-by-pick plan from hundreds of simulated drafts."],
    ["Draft-night rehearsal", `${base}/live-draft`, "Run the real draft room before the night, then follow it live."],
  ];
  return (
    <div className="mt-4">
      <p className="text-sm text-fg-muted">{drafting ? "Draft season. Start here:" : "The season's done. Next year starts here:"}</p>
      <div className="mt-3 grid gap-3 sm:grid-cols-3">
        {items.map(([title, href, body]) => (
          <Link key={title} href={href} className="rounded-xl border border-white/[0.08] bg-ink-900/40 p-4 transition hover:border-accent-400/40">
            <p className="font-display font-semibold">{title}</p>
            <p className="mt-1 text-xs text-fg-subtle">{body}</p>
          </Link>
        ))}
      </div>
    </div>
  );
}

async function CardOfTheWeek({ sleeperLeagueId, href }: { sleeperLeagueId: string; href: string }) {
  const b = await loadBanter(sleeperLeagueId).catch(() => null);
  const card = b?.cardOfTheWeek;
  if (!b || !card || !b.week) return null;
  return (
    <Link
      href={href}
      className="mt-3 flex flex-col gap-1 rounded-xl sm:flex-row sm:items-center sm:gap-3 border border-warn-400/25 bg-warn-400/[0.06] px-4 py-3 text-sm transition hover:border-warn-400/50"
    >
      <span className="text-[11px] font-semibold uppercase tracking-wider text-warn-300">Card of the week · Wk {b.week}</span>
      <span className="min-w-0 font-medium sm:flex-1">{card.headline}</span>
      <span className="text-xs text-fg-subtle">Share it in the group chat &rarr;</span>
    </Link>
  );
}

export function LeagueWeekSkeleton({ name }: { name: string }) {
  return (
    <section className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 sm:p-5" aria-busy="true">
      <p className="font-display text-lg font-semibold">{name}</p>
      <p className="text-xs text-fg-subtle">Simulating this week&hellip;</p>
      <div className="mt-4 grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4">
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-32 animate-pulse rounded-xl bg-white/[0.04]" />
        ))}
      </div>
    </section>
  );
}
