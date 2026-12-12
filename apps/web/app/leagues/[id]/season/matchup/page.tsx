import Link from "next/link";
import { redirect, notFound } from "next/navigation";
import { createClient } from "@/lib/supabase/server";
import { TeamSelect } from "@/components/team-select";
import { InjuryTag } from "@/components/injury-tag";
import { PlayerName } from "@/components/player-card";
import { lockLabel } from "@/lib/gameLocks";
import { loadMatchupView, MATCHUP_SIMS, type MatchupPlayer, type MatchupSide } from "@/lib/matchup";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const fmt = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const whole = (n: number) => String(Math.round(n));

// Matchup: your team (or any team) against any team in the league this week,
// side by side. ?team= is side A (default: yours), ?vs= side B (default: this
// week's real opponent), ?week= the NFL week.
export default async function MatchupPage({ params, searchParams }: { params: { id: string }; searchParams: { team?: string; vs?: string; week?: string } }) {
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

  const requestedWeek = Number(searchParams.week) || undefined;
  // Seed = the Lineup tab's, so your players' simulated weeks are the same ones it uses.
  const view = await loadMatchupView({
    sleeperLeagueId: league.sleeper_league_id,
    seedPrefix: league.id,
    sleeperUsername: league.sleeper_username,
    week: requestedWeek,
    team: Number(searchParams.team) || null,
    opponent: Number(searchParams.vs) || null,
  }).catch(() => null);
  if (!view) {
    return (
      <main className="mx-auto max-w-5xl px-4 py-10">
        <h1 className="text-xl font-semibold">Matchup</h1>
        <p className="mt-3 text-sm text-fg-muted">Couldn&apos;t reach Sleeper just now. Try again in a minute.</p>
      </main>
    );
  }
  const week = view.week;
  const base = `/leagues/${league.id}/season/matchup`;
  const keep = (extra: Record<string, string | number | null | undefined>) => {
    const q = new URLSearchParams();
    const all = { team: searchParams.team, vs: searchParams.vs, week: searchParams.week, ...extra };
    for (const [k, v] of Object.entries(all)) if (v !== undefined && v !== null && v !== "") q.set(k, String(v));
    const s = q.toString();
    return s ? `${base}?${s}` : base;
  };

  const header = (
    <>
      <h1 className="text-xl font-semibold">Matchup: week {week}</h1>
      <p className="mt-1 text-sm text-fg-muted">Your lineup next to anyone in the league this week, player by player, with each side&apos;s range and your odds to win.</p>
      <div className="mt-2 flex gap-3 text-sm text-fg-subtle">
        {week > 1 && (
          <Link href={keep({ week: week - 1 })} className="hover:underline">
            &larr; Week {week - 1}
          </Link>
        )}
        <Link href={keep({ week: week + 1 })} className="hover:underline">
          Week {week + 1} &rarr;
        </Link>
      </div>
    </>
  );

  if (view.kind === "pick-team") {
    return (
      <main className="mx-auto max-w-5xl px-4 py-10">
        {header}
        <div className="mt-6">
          <TeamSelect teams={view.teams} value={null} myRosterId={view.ownRosterId} label="Your team" placeholder="Which team is yours?" />
        </div>
      </main>
    );
  }

  const { a, b, winPct, field } = view;
  const others = view.teams.filter((t) => t.rosterId !== a.rosterId);

  return (
    <main className="mx-auto max-w-5xl px-4 py-10">
      {header}

      <div className="mt-5 flex flex-wrap items-center gap-x-6 gap-y-3">
        <TeamSelect teams={view.teams} value={a.rosterId} myRosterId={view.ownRosterId} label="Team" />
        <TeamSelect
          teams={others.map((t) => ({ ...t, name: t.rosterId === view.realOpponentId ? `${t.name} (opponent)` : t.name }))}
          value={b?.rosterId ?? null}
          myRosterId={view.ownRosterId}
          label="vs"
          param="vs"
          placeholder="Pick an opponent"
        />
      </div>

      {b && winPct !== null ? (
        <>
          <Scoreboard a={a} b={b} winPct={winPct} real={b.rosterId === view.realOpponentId} />
          <LineupTable a={a} b={b} />
          <Bench a={a} b={b} />
        </>
      ) : (
        <p className="mt-6 text-sm text-fg-muted">
          {a.name} has no game in week {week} (a bye, or out of the bracket). Pick any team above to line them up anyway.
        </p>
      )}

      <section className="mt-10">
        <h2 className="text-xs font-medium uppercase tracking-wide text-fg-subtle">{a.name} against everyone this week</h2>
        <p className="mt-1 text-sm text-fg-muted">Each team&apos;s current lineup against yours. Tap a team to see it side by side.</p>
        <table className="mt-3 w-full text-sm">
          <thead className="text-left text-xs text-fg-subtle">
            <tr>
              <th className="py-1 font-normal">Team</th>
              <th className="py-1 text-right font-normal">Projected</th>
              <th className="py-1 text-right font-normal">Your win chance</th>
            </tr>
          </thead>
          <tbody>
            {field.map((r) => (
              <tr key={r.rosterId} className={`border-t border-white/10 ${b?.rosterId === r.rosterId ? "bg-accent-500/10" : ""}`}>
                <td className="py-2">
                  <Link href={keep({ vs: r.rosterId })} className="hover:text-accent-200 hover:underline">
                    {r.name}
                  </Link>
                  {r.realOpponent && <span className="ml-2 rounded bg-white/10 px-1.5 py-0.5 text-xs text-fg-muted">this week</span>}
                </td>
                <td className="py-2 text-right tabular-nums text-fg-muted">
                  {fmt(r.myMean)} vs {fmt(r.theirMean)}
                </td>
                <td className="py-2 text-right">
                  <WinBar pct={r.winPct} />
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </section>

      <p className="mt-8 text-xs text-fg-subtle">
        Both sides use the lineup set in Sleeper (or the best projected lineup if nobody set one). Projections are the same blend of Sleeper&apos;s and
        our model as the Lineup tab, in your league&apos;s scoring. The range under each player is his floor to ceiling: 8 in 10 weeks land between
        them. Win chance comes from {MATCHUP_SIMS.toLocaleString()} simulated weeks of both lineups. Players whose game has started count the points
        they&apos;ve scored. For the lineup most likely to win your real matchup, use{" "}
        <Link href={`/leagues/${league.id}/season/start-sit${a.rosterId !== view.ownRosterId ? `?team=${a.rosterId}` : ""}`} className="text-accent-300 hover:underline">
          Lineup
        </Link>
        .
      </p>
    </main>
  );
}

function WinBar({ pct }: { pct: number }) {
  const tone = pct >= 60 ? "bg-good-400" : pct <= 40 ? "bg-bad-400" : "bg-warn-400";
  return (
    <span className="inline-flex items-center gap-2">
      <span className="hidden h-1.5 w-20 overflow-hidden rounded-full bg-white/10 sm:inline-block" aria-hidden>
        <span className={`block h-1.5 ${tone}`} style={{ width: `${Math.max(2, Math.min(100, pct))}%` }} />
      </span>
      <span className="w-10 tabular-nums">{whole(pct)}%</span>
    </span>
  );
}

function Scoreboard({ a, b, winPct, real }: { a: MatchupSide; b: MatchupSide; winPct: number; real: boolean }) {
  const teamBlock = (s: MatchupSide, pct: number, right = false) => (
    <div className={right ? "text-right" : ""}>
      <p className="truncate font-display text-base font-semibold sm:text-lg">{s.name}</p>
      <p className="text-xs text-fg-subtle">
        {s.record}
        {!s.fromSleeper && " · best projected lineup (none set)"}
      </p>
      <p className="mt-2 font-display text-3xl font-semibold tabular-nums sm:text-4xl">{whole(pct)}%</p>
      <p className="text-sm text-fg-muted">
        {fmt(s.mean)} projected
        <span className="block text-xs text-fg-subtle">
          likely {whole(s.range[0])} to {whole(s.range[1])}
        </span>
      </p>
      {s.scoredSoFar > 0 && <p className="mt-1 text-xs text-fg-subtle">{fmt(s.scoredSoFar)} scored so far</p>}
    </div>
  );
  return (
    <section className="mt-6 rounded-xl border border-white/10 bg-white/5 p-4 sm:p-5">
      <div className="grid grid-cols-2 gap-4">
        {teamBlock(a, winPct)}
        {teamBlock(b, 100 - winPct, true)}
      </div>
      <div className="mt-4 flex h-2 overflow-hidden rounded-full bg-white/10" aria-label={`${a.name} ${whole(winPct)}% to win`}>
        <div className="h-2 bg-accent-400" style={{ width: `${winPct}%` }} />
        <div className="h-2 flex-1 bg-brand2-400/70" />
      </div>
      {!real && <p className="mt-3 text-xs text-fg-subtle">What-if: these two teams don&apos;t play each other this week.</p>}
    </section>
  );
}

function Cell({ p, vs, vsLabel, right = false }: { p: MatchupPlayer | null; vs?: MatchupPlayer | null; vsLabel?: string; right?: boolean }) {
  if (!p) return <td className={`py-2 text-fg-subtle ${right ? "text-right" : ""}`}>Empty</td>;
  const lock = lockLabel(p);
  return (
    <td className={`py-2 align-top ${right ? "text-right" : ""}`}>
      <span className="font-medium">
        <PlayerName id={p.id} name={p.name} compareWith={vs ? [{ id: vs.id, name: vs.name, label: vsLabel }] : undefined} />
      </span>
      {!p.final && <InjuryTag injury={p.injury} status={p.status} />}
      <span className="block text-xs text-fg-subtle">
        {p.position}
        {p.team ? ` · ${p.team}` : ""}
        {p.opponent ? ` vs ${p.opponent}` : ""}
        {lock ? ` · ${lock}` : p.note ? ` · ${p.note}` : ""}
      </span>
    </td>
  );
}

function Points({ p, right = false }: { p: MatchupPlayer | null; right?: boolean }) {
  if (!p) return <td />;
  const shown = p.final ? p.actual ?? 0 : p.projection;
  return (
    <td className={`w-16 py-2 align-top tabular-nums sm:w-24 ${right ? "text-left" : "text-right"}`}>
      <span className="font-medium">{fmt(shown)}</span>
      {!p.final && p.floor !== null && p.ceiling !== null && p.projection > 0 && (
        <span className="block text-xs text-fg-subtle">
          {whole(p.floor)}&ndash;{whole(p.ceiling)}
        </span>
      )}
      {p.final && <span className="block text-xs text-fg-subtle">final</span>}
    </td>
  );
}

function LineupTable({ a, b }: { a: MatchupSide; b: MatchupSide }) {
  const rows = Math.max(a.lineup.length, b.lineup.length);
  return (
    <section className="mt-6">
      <table className="w-full table-fixed text-sm">
        <thead className="text-xs text-fg-subtle">
          <tr>
            <th className="py-1 text-left font-normal">{a.name}</th>
            <th className="w-16 py-1 text-right font-normal sm:w-24">Proj</th>
            <th className="w-12 py-1 font-normal sm:w-16" />
            <th className="w-16 py-1 text-left font-normal sm:w-24">Proj</th>
            <th className="py-1 text-right font-normal">{b.name}</th>
          </tr>
        </thead>
        <tbody>
          {Array.from({ length: rows }, (_, i) => {
            const pa = a.lineup[i]?.player ?? null;
            const pb = b.lineup[i]?.player ?? null;
            const slot = (a.lineup[i] ?? b.lineup[i]).slot.replace("SUPER_FLEX", "SFLX").replace("REC_FLEX", "RFLX").replace("WRRB_FLEX", "W/R").replace("_", " ");
            const edgeA = pa && pb && !pa.final && !pb.final ? pa.projection - pb.projection : 0;
            return (
              <tr key={i} className="border-t border-white/10">
                <Cell p={pa} vs={pb} vsLabel={slot} />
                <Points p={pa} />
                <td className={`py-2 text-center align-top text-xs ${edgeA > 1 ? "text-accent-300" : edgeA < -1 ? "text-brand2-300" : "text-fg-subtle"}`}>{slot}</td>
                <Points p={pb} right />
                <Cell p={pb} vs={pa} vsLabel={slot} right />
              </tr>
            );
          })}
        </tbody>
      </table>
    </section>
  );
}

function Bench({ a, b }: { a: MatchupSide; b: MatchupSide }) {
  const list = (s: MatchupSide, right = false) => (
    <ul className={`space-y-1 text-sm text-fg-muted ${right ? "text-right" : ""}`}>
      {s.bench.map((p) => (
        <li key={p.id}>
          <PlayerName id={p.id} name={p.name} /> <span className="text-xs text-fg-subtle">{p.position}</span>{" "}
          <span className="tabular-nums">{fmt(p.final ? p.actual ?? 0 : p.projection)}</span>
        </li>
      ))}
    </ul>
  );
  return (
    <details className="mt-4 rounded-lg border border-white/10 px-4 py-3">
      <summary className="cursor-pointer text-xs font-medium uppercase tracking-wide text-fg-subtle">Benches</summary>
      <div className="mt-3 grid grid-cols-2 gap-6">
        {list(a)}
        {list(b, true)}
      </div>
    </details>
  );
}
