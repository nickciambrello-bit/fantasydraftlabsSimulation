"use client";

import { useEffect, useState } from "react";
import Link from "next/link";
import { PLAN_STRATEGIES, runStrategy, strategyTrackRecord, summarizeDraftPlan, type DraftPlanResult, type PlanSetup } from "@fantasy-labs/engine";
import { createClient } from "@/lib/supabase/client";
import { Hint } from "@/components/hint";
import type { DraftRoomSetup } from "@/app/api/leagues/[id]/draft-room/route";

const fmt = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const pct = (p: number) => `${Math.round(p * 100)}%`;
const DEPTHS = { quick: 30, standard: 60, deep: 120 } as const;

// Simulation-built draft plan: many full drafts in the league's exact setup for
// each opening strategy, then a pick-by-pick plan from the best one.
export default function DraftPlanClient({
  leagueId,
  rankingSources,
  initialSlot = null,
}: {
  leagueId: string;
  rankingSources: { id: string; name: string }[];
  /** Opened from the slot finder: plan for this slot first. */
  initialSlot?: number | null;
}) {
  const [rankingId, setRankingId] = useState("");
  const [setup, setSetup] = useState<DraftRoomSetup | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [myTeam, setMyTeam] = useState("");
  const [slot, setSlot] = useState<number | 0>(0); // 0 = follow the Rumble odds
  const [depth, setDepth] = useState<keyof typeof DEPTHS>("standard");
  const [progress, setProgress] = useState<number | null>(null);
  const [plan, setPlan] = useState<(DraftPlanResult & { slot: number | 0 }) | null>(null);
  const [saveState, setSaveState] = useState<"idle" | "saving" | "error" | string>("idle");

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

  const n = setup?.teams.length ?? 12;
  const myOdds = setup ? setup.slotOdds[setup.teams.findIndex((t) => t.id === myTeam)] ?? [] : [];
  const likeliest = myOdds.length ? myOdds.indexOf(Math.max(...myOdds)) + 1 : 1;
  const realSlot = setup?.realOrder ? setup.realOrder.indexOf(myTeam) + 1 : null;

  useEffect(() => {
    if (setup && !setup.realOrder) setSlot(initialSlot && initialSlot <= n ? initialSlot : likeliest);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [myTeam, setup]);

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
      userSlot: setup.realOrder ? null : slot || null,
    };
    const runs = DEPTHS[depth];
    const results: Parameters<typeof summarizeDraftPlan>[1] = [];
    setPlan(null);
    setSaveState("idle");
    setProgress(0);
    let i = 0;
    const step = () => {
      const strategy = PLAN_STRATEGIES[i];
      results.push({ strategy, runs: runStrategy(planSetup, strategy, runs, `${myTeam}|${slot}`) });
      i += 1;
      setProgress(i / PLAN_STRATEGIES.length);
      if (i < PLAN_STRATEGIES.length) setTimeout(step, 0);
      else {
        setPlan({ ...summarizeDraftPlan(planSetup, results), slot });
        setProgress(null);
      }
    };
    setTimeout(step, 30);
  }

  async function save() {
    if (!plan || !setup) return;
    setSaveState("saving");
    try {
      const supabase = createClient();
      const {
        data: { user },
      } = await supabase.auth.getUser();
      if (!user) throw new Error("Not signed in.");
      const slotLabel = realSlot ? `pick ${realSlot}` : plan.slot ? `pick ${plan.slot}` : "draft-order odds";
      const { data: saved, error } = await supabase
        .from("draft_plans")
        .insert({
          league_id: leagueId,
          user_id: user.id,
          name: `${plan.best.label} from ${slotLabel} (${new Date().toLocaleDateString()})`,
          draft_slot: realSlot ?? (plan.slot || null),
        })
        .select("id")
        .single();
      if (error || !saved) throw new Error(error?.message ?? "Could not save.");
      const seen = new Set<number>();
      const rounds = plan.rows
        .filter((r) => !seen.has(r.round) && seen.add(r.round))
        .map((r) => ({
          draft_plan_id: saved.id,
          round: r.round,
          primary_target_name: r.targets[0]?.player.name ?? null,
          primary_target_position: r.positions[0]?.position ?? null,
          pivot_notes: r.pivot,
          notes: [
            r.targets.length ? `Usually you get: ${r.targets.map((t) => `${t.player.name} (${pct(t.share)})`).join(", ")}.` : "",
            r.likelyThere.length ? `Likely there: ${r.likelyThere.map((l) => `${l.player.name} (${pct(l.available)})`).join(", ")}.` : "",
          ]
            .filter(Boolean)
            .join(" "),
        }));
      const { error: roundsError } = await supabase.from("draft_plan_rounds").insert(rounds);
      if (roundsError) throw new Error(roundsError.message);
      setSaveState(saved.id);
    } catch {
      setSaveState("error");
    }
  }

  if (loadError) return <p className="rounded-lg border border-bad-500/30 bg-bad-500/10 p-4 text-sm text-bad-200">{loadError}</p>;
  if (!setup) return <p className="text-sm text-fg-subtle">Loading your league from Sleeper and simulating the draft order...</p>;

  const pickLabel = (overall: number) => {
    const round = Math.ceil(overall / n);
    return `${round}.${String(overall - (round - 1) * n).padStart(2, "0")}`;
  };
  const best = plan?.best;
  const myKeeper = setup.keepers.find((k) => k.teamId === myTeam);

  return (
    <div className="space-y-5">
      <div className="grid gap-4 rounded-lg border border-white/10 bg-white/5 p-4 sm:grid-cols-2 lg:grid-cols-4">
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
          {setup.rankings && (
            <span className="mt-1 block text-xs text-fg-subtle">
              {setup.rankings.matched} players matched{setup.rankings.added ? `, ${setup.rankings.added} added (rookies and others Sleeper doesn't project yet)` : ""}
            </span>
          )}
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
          <span className="mb-1 block text-fg-muted">Plan for</span>
          {setup.realOrder ? (
            <span className="block py-2 text-fg-muted">Pick {realSlot} (Sleeper&apos;s draft order)</span>
          ) : (
            <select value={slot} onChange={(e) => setSlot(Number(e.target.value))} className="w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 outline-none">
              {Array.from({ length: n }, (_, i) => (
                <option key={i} value={i + 1}>
                  Pick {i + 1} ({pct(myOdds[i] ?? 0)} likely){i + 1 === likeliest ? ", most likely" : ""}
                </option>
              ))}
              <option value={0}>Any slot, by your draft-order odds</option>
            </select>
          )}
        </label>
        <label className="text-sm">
          <span className="mb-1 block text-fg-muted">Depth</span>
          <select value={depth} onChange={(e) => setDepth(e.target.value as keyof typeof DEPTHS)} className="w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 outline-none">
            <option value="quick">Quick ({DEPTHS.quick} drafts per strategy)</option>
            <option value="standard">Standard ({DEPTHS.standard} drafts per strategy)</option>
            <option value="deep">Deep ({DEPTHS.deep} drafts per strategy)</option>
          </select>
        </label>
      </div>
      <p className="text-xs text-fg-subtle">
        Every simulated draft uses your league&apos;s setup: {setup.rounds} rounds, snake, keepers in their keeper rounds
        {myKeeper ? ` (yours: ${myKeeper.player.name}, round ${myKeeper.round})` : ""}, traded {setup.draftSeason} picks, and opponents drafting
        with their habits from {setup.historySeasons} past draft{setup.historySeasons === 1 ? "" : "s"}.
      </p>
      <button
        onClick={run}
        disabled={progress !== null}
        className="rounded-md bg-accent-500 px-4 py-2 text-sm font-medium text-black hover:bg-accent-400 disabled:opacity-50"
      >
        {progress !== null ? `Simulating drafts... ${pct(progress)}` : plan ? "Run again" : "Build my draft plan"}
      </button>

      {plan && best && (
        <>
          <section className="rounded-xl border border-accent-500/30 bg-accent-500/5 p-4">
            <p className="text-xs uppercase tracking-wide text-accent-300/80">Best plan</p>
            <h2 className="mt-1 text-lg font-semibold">{best.label}</h2>
            <p className="mt-1 text-sm text-fg-muted">
              Across {plan.runs} simulated drafts, it left you with {fmt(best.mean)} projected pts/wk, about the{" "}
              {ordinal(Math.round(best.finish))}-best roster in the league on average, and a top-3 roster {pct(best.top3)} of the time.
              {plan.strategies[1] && plan.strategies[1].mean > best.mean - 0.5
                ? ` ${plan.strategies[1].label} was nearly as good (${fmt(best.mean - plan.strategies[1].mean)} pts/wk behind), so either works.`
                : ""}
            </p>
            <div className="mt-3 flex flex-wrap gap-3 text-sm">
              <button onClick={save} disabled={saveState === "saving" || saveState.length > 10} className="rounded-md border border-accent-400/50 px-3 py-1.5 hover:bg-accent-500/10 disabled:opacity-60">
                {saveState === "saving" ? "Saving..." : saveState.length > 10 ? "Saved" : "Save this plan"}
              </button>
              {saveState.length > 10 && (
                <Link href={`/leagues/${leagueId}/draft-plans/${saveState}`} className="py-1.5 text-accent-300 hover:underline">
                  Open saved plan
                </Link>
              )}
              {saveState === "error" && <span className="py-1.5 text-bad-300">Couldn&apos;t save. Try again.</span>}
            </div>
          </section>

          <section className="rounded-xl border border-white/10 bg-white/5 p-4">
            <h3 className="mb-2 text-sm font-medium">Your picks, one by one</h3>
            <div className="space-y-3">
              {plan.rows.map((r) => (
                <article key={r.index} className="grid gap-2 border-t border-white/10 pt-3 text-sm sm:grid-cols-[5rem_1fr_1fr]">
                  <div>
                    <b>{pickLabel(r.overall)}</b>
                    <span className="block text-xs text-fg-subtle">Round {r.round}</span>
                  </div>
                  <div>
                    <span className="text-xs text-fg-subtle">Target </span>
                    {r.positions
                      .slice(0, 2)
                      .map((p) => `${p.position} (${pct(p.share)})`)
                      .join(" or ")}
                    <span className="mt-1 block">
                      {r.targets.map((t, i) => (
                        <span key={t.player.id}>
                          {i > 0 && ", "}
                          <b>{t.player.name}</b> <span className="text-xs text-fg-subtle">{t.player.position} · there {pct(t.available)}</span>
                        </span>
                      ))}
                    </span>
                  </div>
                  <div className="text-xs text-fg-muted">
                    {r.likelyThere.length > 0 && (
                      <span className="block">Also likely there: {r.likelyThere.map((l) => `${l.player.name} (${pct(l.available)})`).join(", ")}</span>
                    )}
                    <span className="mt-1 block text-warn-200/80">{r.pivot}</span>
                  </div>
                </article>
              ))}
            </div>
          </section>

          <section className="rounded-xl border border-white/10 bg-white/5 p-4">
            <h3 className="mb-2 text-sm font-medium">Every strategy tested</h3>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead className="text-xs text-fg-subtle">
                  <tr>
                    <th className="py-1">Strategy</th>
                    <th className="text-right">Roster pts/wk</th>
                    <th className="text-right">Avg rank</th>
                    <th className="text-right">Top-3 roster</th>
                    <th className="hidden text-right sm:table-cell">Worst 10%</th>
                    <th className="text-right">
                      <Hint text="Points per season vs best fit in real past seasons (2018-2025), from a similar draft slot" className="uppercase" align="right">
                        Past seasons ⓘ
                      </Hint>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {plan.strategies.map((s, i) => (
                    <tr key={s.id} className={`border-t border-white/10 ${i === 0 ? "text-accent-200" : ""}`}>
                      <td className="py-1.5">{s.label}</td>
                      <td className="text-right">
                        {fmt(s.mean)}
                        {i > 0 && <span className="text-xs text-fg-subtle"> ({fmt(s.mean - best.mean)})</span>}
                      </td>
                      <td className="text-right">{fmt(s.finish)}</td>
                      <td className="text-right">{pct(s.top3)}</td>
                      <td className="hidden text-right sm:table-cell">{fmt(s.downside)}</td>
                      <td className="text-right">{pastSeasons(s.id, realSlot ?? (plan.slot || null), setup?.teams.length ?? 10)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="mt-2 text-xs text-fg-subtle">
              Each strategy fixes the position of your first picks, then takes the best fit for your roster. Every strategy sees the same draft
              orders and opponent picks, so the gaps come from the strategy itself. &quot;There&quot; is how often that player was still on the board at that
              pick. Roster pts/wk is your best lineup plus a little credit for bench depth, from Sleeper&apos;s projections in your scoring.
              Past seasons is a reality check from real 2018-2025 seasons: points per season vs best fit from a similar slot, and how many of 7
              seasons it came out ahead. RB-first starts did best from early picks; WR-first and an early QB lagged. One season is mostly luck.
            </p>
          </section>
        </>
      )}
    </div>
  );
}

function pastSeasons(id: string, slot: number | null, teams: number) {
  const t = strategyTrackRecord(id, slot, teams);
  if (!t || id === "best-fit") return <span className="text-fg-subtle">-</span>;
  return (
    <span className={t.pts >= 5 ? "text-good-300" : t.pts < 0 ? "text-bad-300" : "text-fg-muted"}>
      {t.pts >= 0 ? "+" : ""}
      {Math.round(t.pts)} <span className="text-xs text-fg-subtle">({t.seasonsAhead}/{t.seasons})</span>
    </span>
  );
}

function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
