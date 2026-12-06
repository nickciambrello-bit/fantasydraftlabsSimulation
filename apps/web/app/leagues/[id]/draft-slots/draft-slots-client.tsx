"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { simulateDraftSlot, summarizeDraftSlots, type DraftSlotComparison, type DraftSlotRun, type PlanSetup } from "@fantasy-labs/engine";
import { PlayerTags } from "@/components/player-tags";
import { Hint } from "@/components/hint";
import type { DraftRoomSetup } from "@/app/api/leagues/[id]/draft-room/route";
import { PlayerName } from "@/components/player-card";

const fmt = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const pct = (p: number) => `${Math.round(p * 100)}%`;
const DEPTHS = { quick: 20, standard: 40, deep: 80 } as const;

// Draft slot finder: simulate drafts from every slot and compare the starting lineups.
export default function DraftSlotsClient({ leagueId, rankingSources }: { leagueId: string; rankingSources: { id: string; name: string }[] }) {
  const [rankingId, setRankingId] = useState("");
  const [setup, setSetup] = useState<DraftRoomSetup | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [myTeam, setMyTeam] = useState("");
  const [depth, setDepth] = useState<keyof typeof DEPTHS>("quick");
  const [progress, setProgress] = useState<number | null>(null);
  const [result, setResult] = useState<DraftSlotComparison | null>(null);
  const [open, setOpen] = useState<number | null>(null);

  useEffect(() => {
    setSetup(null);
    fetch(`/api/leagues/${leagueId}/draft-room${rankingId ? `?rankings=${rankingId}` : ""}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Could not load your league.");
        setSetup(data);
        setMyTeam((t) => t || data.userTeam || data.teams[0]?.id || "");
      })
      .catch((e) => setLoadError(e.message));
  }, [leagueId, rankingId]);

  function run() {
    if (!setup) return;
    const planSetup: PlanSetup = {
      players: setup.players,
      keepers: setup.keepers,
      teams: setup.teams.map((t) => t.id),
      slotOdds: setup.slotOdds,
      realOrder: setup.realOrder,
      pickOwners: setup.pickOwners,
      profiles: setup.profiles,
      slots: setup.slots,
      rounds: setup.rounds,
      replacement: setup.replacement,
      userTeam: myTeam,
      userSlot: null,
    };
    const runs = DEPTHS[depth];
    const n = setup.teams.length;
    const done: DraftSlotRun[] = [];
    setResult(null);
    setOpen(null);
    setProgress(0);
    const step = () => {
      done.push(simulateDraftSlot(planSetup, done.length + 1, { runs, seed: `${myTeam}|slots` }));
      setProgress(done.length / n);
      if (done.length < n) setTimeout(step, 0);
      else {
        const r = summarizeDraftSlots(planSetup, done);
        setResult(r);
        setOpen(r.best);
        setProgress(null);
      }
    };
    setTimeout(step, 30);
  }

  if (loadError) return <p className="rounded-lg border border-bad-500/30 bg-bad-500/10 p-4 text-sm text-bad-200">{loadError}</p>;
  if (!setup) return <p className="text-sm text-fg-subtle">Loading your league from Sleeper and working out everyone&apos;s keepers...</p>;

  const n = setup.teams.length;
  const teamName = (id: string) => setup.teams.find((t) => t.id === id)?.name ?? id;
  const pickLabel = (overall: number) => {
    const round = Math.ceil(overall / n);
    return `${round}.${String(overall - (round - 1) * n).padStart(2, "0")}`;
  };
  const realSlot = setup.realOrder ? setup.realOrder.indexOf(myTeam) + 1 : null;
  const otherKeepers = setup.keepers.filter((k) => k.teamId !== myTeam);
  const myKeeper = setup.keepers.find((k) => k.teamId === myTeam);

  // Scale for the range bars: every slot's 10th-90th percentile on one axis.
  const lo = result ? Math.min(...result.slots.map((s) => s.starters.low)) : 0;
  const hi = result ? Math.max(...result.slots.map((s) => s.starters.high)) : 1;
  const x = (v: number) => `${((v - lo) / Math.max(0.1, hi - lo)) * 100}%`;
  const best = result?.slots.find((s) => s.slot === result.best);
  const tied = result ? result.ranked.filter((sl) => result.slots[sl - 1].tiedWithBest) : [];
  const selected = result && open ? result.slots[open - 1] : null;
  // JandO-style lottery: Rumble finishers choose their slot in finishing order, so the odds are of choosing 1st, 2nd... not of a slot.
  const chooseOdds = !setup.realOrder ? setup.slotOdds[setup.teams.findIndex((t) => t.id === myTeam)] ?? null : null;

  return (
    <div className="space-y-5">
      <div className="grid gap-4 rounded-lg border border-white/10 bg-white/5 p-4 sm:grid-cols-3">
        <label className="text-sm">
          <span className="mb-1 block text-fg-muted">Player rankings</span>
          <select value={rankingId} onChange={(e) => setRankingId(e.target.value)} className="w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 outline-none">
            <option value="">Sleeper projections (no upload)</option>
            {rankingSources.map((r) => (
              <option key={r.id} value={r.id}>
                {r.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-fg-muted">Your team</span>
          <select value={myTeam} onChange={(e) => setMyTeam(e.target.value)} className="w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 outline-none">
            {setup.teams.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name}
              </option>
            ))}
          </select>
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-fg-muted">Depth</span>
          <select value={depth} onChange={(e) => setDepth(e.target.value as keyof typeof DEPTHS)} className="w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 outline-none">
            <option value="quick">Quick ({DEPTHS.quick} drafts per opening, per slot)</option>
            <option value="standard">Standard ({DEPTHS.standard})</option>
            <option value="deep">Deep ({DEPTHS.deep}, slower)</option>
          </select>
        </label>
      </div>

      <details className="rounded-lg border border-white/10 bg-white/5 p-4 text-sm">
        <summary className="cursor-pointer text-fg-muted">
          Keepers assumed: {setup.keepers.length} ({myKeeper ? `yours: ${myKeeper.player.name}, round ${myKeeper.round}` : "none for you"})
        </summary>
        <ul className="mt-2 grid gap-1 text-xs text-fg-muted sm:grid-cols-2">
          {[...(myKeeper ? [myKeeper] : []), ...otherKeepers].map((k) => (
            <li key={k.teamId + k.player.id}>
              <b className="text-fg-muted">{teamName(k.teamId)}</b>: <PlayerName id={k.player.id} name={k.player.name} /> ({k.player.position}), round {k.round}
              <span className="text-fg-subtle"> · {k.source === "saved" ? "saved on Keepers page" : "most likely keeper"}</span>
            </li>
          ))}
        </ul>
        <p className="mt-2 text-xs text-fg-subtle">
          Kept players are off the board and each one uses up his team&apos;s pick in his keeper round. Save real keepers on the Keepers page to
          replace a guess.
        </p>
      </details>

      {realSlot ? (
        <p className="rounded-lg border border-warn-500/30 bg-warn-500/10 p-3 text-xs text-warn-100">
          Sleeper already has next year&apos;s draft order (you pick {realSlot}). The comparison still moves you to each slot, keeping everyone
          else&apos;s real spot.
        </p>
      ) : null}

      <button
        onClick={run}
        disabled={progress !== null}
        className="rounded-md bg-accent-500 px-4 py-2 text-sm font-medium text-black hover:bg-accent-400 disabled:opacity-50"
      >
        {progress !== null ? `Simulating pick ${Math.min(n, Math.floor(progress * n) + 1)} of ${n}...` : result ? "Run again" : "Compare every draft slot"}
      </button>

      {result && best && (
        <>
          <section className="rounded-xl border border-accent-500/30 bg-accent-500/5 p-4">
            <p className="text-xs uppercase tracking-wide text-accent-300/80">If you get to choose</p>
            <h2 className="mt-1 text-lg font-semibold">Take pick {best.slot}</h2>
            <p className="mt-1 text-sm text-fg-muted">
              From pick {best.slot}, your starting lineup projects about {fmt(best.starters.mean)} pts/wk (usually {fmt(best.starters.low)} to{" "}
              {fmt(best.starters.high)}), opening {best.strategy.label.replace(" start", "").toLowerCase()}.
              {tied.length === n
                ? ` The slot barely matters this year: every pick is within ${fmt(Math.max(...result.slots.map((x) => -x.vsBest.mean)))} pts/wk of it, which is inside the simulation's noise. If you want an order anyway: ${result.ranked.join(", ")}.`
                : tied.length > 1
                  ? ` Picks ${listJoin(tied.filter((sl) => sl !== best.slot).map(String))} are within the simulation's noise of it, so any of them is fine. Full order of preference: ${result.ranked.join(", ")}.`
                  : ` Your full order of preference: ${result.ranked.join(", ")}.`}
            </p>
            <p className="mt-2 text-sm text-warn-100/90">
              Reality check: in 7 real past seasons, the slot made much less difference than how the draft went after it, and this kind of
              simulation could not tell in advance which slot would turn out best. The one steady pattern was small: picks 9 to 12 beat an average
              slot every season, by about 4 pts per season, and picks 1 to 4 usually lagged. So if two slots look close here, lean later.
            </p>
            {chooseOdds && (
              <p className="mt-2 text-xs text-fg-subtle">
                In the Royal Rumble, the winner chooses a slot first, then the next finisher, and so on. You have a {pct(chooseOdds[0] ?? 0)} chance
                to choose first and {pct(chooseOdds.slice(0, 3).reduce((a, b) => a + b, 0))} to choose in the top 3. If your top slot is gone when it&apos;s
                your turn, take the next one on the list above.
              </p>
            )}
          </section>

          <section className="rounded-xl border border-white/10 bg-white/5 p-4">
            <h3 className="mb-1 text-sm font-medium">Every slot, side by side</h3>
            <p className="mb-3 text-xs text-fg-subtle">
              Bar = your starting lineup in the middle 80% of simulated drafts; dot = average. Tap a slot to see its lineup and pick-by-pick plan.
            </p>
            <div className="space-y-1">
              <div className="hidden grid-cols-[3.5rem_1fr_4rem_5.5rem_7rem_5rem] gap-3 px-2 text-[11px] uppercase tracking-wide text-fg-subtle sm:grid">
                <span>Pick</span>
                <span>Starting lineup, pts/wk</span>
                <span className="text-right">Avg</span>
                <span className="text-right">vs best</span>
                <span>Opening</span>
                <span className="text-right">
                  <Hint text="Points per season vs the average slot in real 2018-2025 seasons, and how many of 7 seasons it beat the average" className="uppercase" align="right">
                    Past seasons ⓘ
                  </Hint>
                </span>
              </div>
              {result.slots.map((s) => {
                const isBest = s.slot === result.best;
                return (
                  <button
                    key={s.slot}
                    onClick={() => setOpen(s.slot)}
                    aria-pressed={open === s.slot}
                    className={`grid w-full grid-cols-[3.5rem_1fr_4rem] items-center gap-3 rounded-md px-2 py-1.5 text-left text-sm transition sm:grid-cols-[3.5rem_1fr_4rem_5.5rem_7rem_5rem] ${
                      open === s.slot ? "bg-white/10" : "hover:bg-white/5"
                    }`}
                  >
                    <span>
                      <b className={isBest ? "text-accent-300" : ""}>{s.slot}</b>
                    </span>
                    <span className="relative h-4 rounded bg-black/30">
                      <span
                        className={`absolute top-1 h-2 rounded ${isBest ? "bg-accent-400/60" : s.tiedWithBest ? "bg-accent-400/30" : "bg-white/20"}`}
                        style={{ left: x(s.starters.low), width: `calc(${x(s.starters.high)} - ${x(s.starters.low)})` }}
                      />
                      <span className={`absolute top-0.5 h-3 w-1 rounded ${isBest ? "bg-accent-300" : "bg-white"}`} style={{ left: x(s.starters.mean) }} />
                    </span>
                    <span className="text-right tabular-nums">{fmt(s.starters.mean)}</span>
                    <span className={`hidden text-right text-xs tabular-nums sm:block ${s.tiedWithBest ? "text-accent-200/80" : "text-fg-subtle"}`}>
                      {isBest ? "best" : `${fmt(s.vsBest.mean)}`}
                      {!isBest && <span className="block text-[10px] text-fg-subtle">±{fmt((s.vsBest.high - s.vsBest.low) / 2)}</span>}
                    </span>
                    <span className="hidden text-xs text-fg-muted sm:block">{s.strategy.label.replace(" every pick", "").replace(" start", "")}</span>
                    <span className={`hidden text-right text-xs tabular-nums sm:block ${s.past.pts >= 3 ? "text-good-300" : s.past.pts <= -3 ? "text-bad-300" : "text-fg-muted"}`}>
                      {s.past.pts >= 0 ? "+" : ""}
                      {Math.round(s.past.pts)} <span className="text-fg-subtle">({s.past.seasonsAhead}/{s.past.seasons})</span>
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="mt-3 text-xs text-fg-subtle">
              Green bars are within the noise of the best slot. Every slot faces the same simulated opponents and draft orders, so the gaps come from
              the slot itself. Each slot tries {result.slots[0]?.strategies.length ?? 0} openings (best fit and the RB/WR starts) over {result.runs} drafts
              each and keeps the best.
            </p>
          </section>

          {selected && (
            <section className="grid gap-4 lg:grid-cols-2">
              <div className="rounded-xl border border-white/10 bg-white/5 p-4">
                <h3 className="text-sm font-medium">Pick {selected.slot}: your usual starting lineup</h3>
                <p className="mb-2 text-xs text-fg-subtle">
                  A typical draft from this slot (the one in the middle). {fmt(selected.starters.mean)} pts/wk on average, roster rank about{" "}
                  {fmt(selected.finish)} of {n}, top-3 roster {pct(selected.top3)} of the time.
                </p>
                <table className="w-full text-sm">
                  <tbody>
                    {selected.lineup.map((l, i) => (
                      <tr key={i} className="border-t border-white/10">
                        <td className="w-14 py-1.5 text-xs text-fg-subtle">{l.slot.replace("SUPER_FLEX", "SFLEX").replace("WRRB_FLEX", "W/R").replace("REC_FLEX", "W/T")}</td>
                        <td className="py-1.5">
                          {l.player ? (
                            <>
                              <PlayerName id={l.player.id} name={l.player.name} /> <span className="text-xs text-fg-subtle">{l.player.position}</span>
                              <PlayerTags player={l.player} />
                            </>
                          ) : (
                            <span className="text-fg-subtle">Waiver-level player</span>
                          )}
                        </td>
                        <td className="py-1.5 text-xs text-fg-subtle">{l.keeper ? <span className="rounded bg-keeper-500/20 px-1 text-keeper-200">keeper</span> : l.round ? `Rd ${l.round}` : ""}</td>
                        <td className="py-1.5 text-right tabular-nums">{fmt(l.weekly)}</td>
                      </tr>
                    ))}
                    <tr className="border-t border-white/20 font-medium">
                      <td />
                      <td className="py-1.5">Total</td>
                      <td />
                      <td className="py-1.5 text-right tabular-nums">{fmt(selected.lineup.reduce((a, l) => a + l.weekly, 0))}</td>
                    </tr>
                  </tbody>
                </table>
                {selected.keepers.map((k) => (
                  <p key={k.player.id} className="mt-2 text-xs text-fg-subtle">
                    From pick {selected.slot}, your keeper <PlayerName id={k.player.id} name={k.player.name} /> uses pick {pickLabel(k.overall)}.
                  </p>
                ))}
              </div>

              <div className="rounded-xl border border-white/10 bg-white/5 p-4">
                <h3 className="text-sm font-medium">Pick {selected.slot}: what to take at each pick</h3>
                <p className="mb-2 text-xs text-fg-subtle">Best opening here: {selected.strategy.label}. Share = how often that position was the pick.</p>
                <table className="w-full text-sm">
                  <tbody>
                    {selected.picks.map((p) => (
                      <tr key={p.index} className="border-t border-white/10 align-top">
                        <td className="w-12 py-1.5 tabular-nums text-fg-muted">{pickLabel(p.overall)}</td>
                        <td className="w-24 py-1.5">
                          <b>{p.positions[0]?.position}</b> <span className="text-xs text-fg-subtle">{pct(p.positions[0]?.share ?? 0)}</span>
                          {p.positions[1] && p.positions[1].share >= 0.2 && (
                            <span className="block text-xs text-fg-subtle">
                              or {p.positions[1].position} {pct(p.positions[1].share)}
                            </span>
                          )}
                        </td>
                        <td className="py-1.5 text-xs text-fg-muted">{p.players.map((x) => `${x.player.name} ${pct(x.share)}`).join(", ")}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <Link href={`/leagues/${leagueId}/simulate?slot=${selected.slot}`} className="mt-3 inline-block text-sm text-accent-300 hover:underline">
                  Build a full draft plan from pick {selected.slot}
                </Link>
              </div>
            </section>
          )}

          <p className="text-xs text-fg-subtle">
            Points are projections in your league&apos;s scoring, from the same draft board as the Draft Plan (market order bent toward how your league
            drafts, lineup need, half-strength price fixes). Ranges cover draft-day uncertainty only: injuries and breakouts after the draft usually
            matter more than the slot. Past seasons: points per season vs an average slot in real 2018-2025 seasons (12 teams, with and without
            keepers, no waivers) and how many of 7 seasons that slot beat the average.
          </p>
        </>
      )}
    </div>
  );
}

function listJoin(xs: string[]) {
  if (xs.length <= 1) return xs.join("");
  return `${xs.slice(0, -1).join(", ")} and ${xs[xs.length - 1]}`;
}
