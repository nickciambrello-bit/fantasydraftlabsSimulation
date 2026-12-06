"use client";

import { PlayerTags } from "@/components/player-tags";
import { useEffect, useMemo, useRef, useState } from "react";
import {
  createRng,
  opponentPick,
  placeKeepers,
  recommendPick,
  rosterScore,
  sampleDraftOrder,
  snakePicks,
  type BoardPick,
  type Recommendation,
  type RoomPlayer,
} from "@fantasy-labs/engine";
import type { DraftRoomSetup } from "@/app/api/leagues/[id]/draft-room/route";
import { PlayerName } from "@/components/player-card";

type Made = { player: RoomPlayer; teamId: string; keeper: boolean };

const TABS = ["ALL", "QB", "RB", "WR", "TE", "FLEX", "K", "DEF"] as const;
const BOT_DELAY_MS = 220;
const fmt = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const pct = (p: number) => `${Math.round(p * 100)}%`;

// Mock draft in the league's exact setup (keepers, traded picks, Royal Rumble
// draft order, each manager's drafting habits) with the Draft Room pick
// recommender on every one of your picks.
export default function MockDraftClient({ leagueId, rankingSources }: { leagueId: string; rankingSources: { id: string; name: string }[] }) {
  const [rankingId, setRankingId] = useState("");
  const [setup, setSetup] = useState<DraftRoomSetup | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [myTeam, setMyTeam] = useState("");
  const [orderMode, setOrderMode] = useState<"rumble" | "slot">("rumble");
  const [mySlot, setMySlot] = useState(1);

  const [picks, setPicks] = useState<BoardPick[] | null>(null);
  const [bySlot, setBySlot] = useState<string[]>([]);
  const [made, setMade] = useState<Map<number, Made>>(new Map());
  const [available, setAvailable] = useState<RoomPlayer[]>([]);
  const [rosters, setRosters] = useState<Record<string, RoomPlayer[]>>({});
  const [index, setIndex] = useState(0);
  const [fast, setFast] = useState(false);
  const [rec, setRec] = useState<Recommendation | null>(null);
  const [thinking, setThinking] = useState(false);
  const [tab, setTab] = useState<(typeof TABS)[number]>("ALL");
  const [search, setSearch] = useState("");
  const rngRef = useRef(createRng(Date.now()));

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

  const teamName = (id: string) => setup?.teams.find((t) => t.id === id)?.name ?? `Team ${id}`;
  const n = setup?.teams.length ?? 12;
  const pick = picks?.[index];
  const complete = picks !== null && index >= picks.length;
  const myTurn = !!pick && pick.teamId === myTeam && !pick.keeper;

  function start() {
    if (!setup) return;
    const rng = rngRef.current;
    let order: string[];
    if (setup.realOrder) order = setup.realOrder;
    else {
      order = sampleDraftOrder(setup.slotOdds, rng).map((i) => setup.teams[i].id);
      if (orderMode === "slot") {
        const others = order.filter((t) => t !== myTeam);
        others.splice(mySlot - 1, 0, myTeam);
        order = others;
      }
    }
    const board: BoardPick[] = placeKeepers(
      snakePicks(order, setup.rounds, (round, original) => setup.pickOwners[`${round}-${original}`] ?? original),
      setup.keepers
    );
    const startRosters: Record<string, RoomPlayer[]> = Object.fromEntries(setup.teams.map((t) => [t.id, []]));
    for (const p of board) if (p.keeper) startRosters[p.teamId].push(p.keeper);
    setBySlot(order);
    setPicks(board);
    setMade(new Map());
    setAvailable(setup.players);
    setRosters(startRosters);
    setIndex(0);
    setRec(null);
  }

  function record(p: BoardPick, player: RoomPlayer, keeper: boolean) {
    setMade((m) => new Map(m).set(p.overall, { player, teamId: p.teamId, keeper }));
    if (!keeper) {
      setAvailable((a) => a.filter((x) => x.id !== player.id));
      setRosters((r) => ({ ...r, [p.teamId]: [...(r[p.teamId] ?? []), player] }));
    }
    setIndex((i) => i + 1);
    setRec(null);
  }

  // Keepers fill in instantly, opponents pick on a short timer, and the board stops on your picks.
  useEffect(() => {
    if (!setup || !pick || myTurn) return;
    if (pick.keeper) {
      record(pick, pick.keeper, true);
      return;
    }
    const t = setTimeout(
      () => {
        const chosen = opponentPick(available, rosters[pick.teamId] ?? [], setup.profiles[pick.teamId] ?? null, pick.round, setup.rounds, rngRef.current);
        if (chosen) record(pick, chosen, false);
      },
      fast ? 0 : BOT_DELAY_MS
    );
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, picks, myTurn, fast]);

  // On your pick: run the recommender (it plays the rest of the draft out many times).
  useEffect(() => {
    if (!setup || !picks || !myTurn) return;
    setFast(false);
    setThinking(true);
    const t = setTimeout(() => {
      const remaining = picks.slice(index).filter((p) => !p.keeper);
      const result = recommendPick({
        available,
        rosters,
        picks: remaining,
        userTeam: myTeam,
        profiles: setup.profiles,
        slots: setup.slots,
        rounds: setup.rounds,
        replacement: setup.replacement,
        rollouts: 30,
        seed: `${index}`,
      });
      setRec(result);
      setThinking(false);
    }, 30);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [index, picks, myTurn]);

  const shown = useMemo(() => {
    const q = search.trim().toLowerCase();
    return available
      .filter((p) => tab === "ALL" || (tab === "FLEX" ? ["RB", "WR", "TE"].includes(p.position ?? "") : p.position === tab))
      .filter((p) => !q || p.name.toLowerCase().includes(q))
      .slice(0, 40);
  }, [available, tab, search]);

  const pickLabel = (p: { round: number; overall: number }) => `${p.round}.${String(p.overall - (p.round - 1) * n).padStart(2, "0")}`;

  if (loadError) return <p className="rounded-lg border border-bad-500/30 bg-bad-500/10 p-4 text-sm text-bad-200">{loadError}</p>;
  if (!setup) return <p className="text-sm text-fg-subtle">Loading your league from Sleeper and simulating the draft order...</p>;

  if (!picks) {
    const myIndex = setup.teams.findIndex((t) => t.id === myTeam);
    const myOdds = setup.slotOdds[myIndex] ?? [];
    const expected = myOdds.reduce((s, p, i) => s + p * (i + 1), 0);
    const saved = setup.keepers.filter((k) => k.source === "saved").length;
    return (
      <div className="space-y-4">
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
            <span className="mb-1 block text-fg-muted">Draft order</span>
            {setup.realOrder ? (
              <span className="block py-2 text-fg-muted">Sleeper&apos;s {setup.draftSeason} draft order</span>
            ) : (
              <select value={orderMode} onChange={(e) => setOrderMode(e.target.value as "rumble" | "slot")} className="w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 outline-none">
                <option value="rumble">Simulate the draft order</option>
                <option value="slot">Pick my slot</option>
              </select>
            )}
          </label>
          {!setup.realOrder && orderMode === "slot" ? (
            <label className="text-sm">
              <span className="mb-1 block text-fg-muted">Your slot</span>
              <select value={mySlot} onChange={(e) => setMySlot(Number(e.target.value))} className="w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 outline-none">
                {Array.from({ length: n }, (_, i) => (
                  <option key={i} value={i + 1}>
                    Pick {i + 1} ({pct(myOdds[i] ?? 0)} likely)
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <div className="text-sm">
              <span className="mb-1 block text-fg-muted">Your expected slot</span>
              <span className="block py-2 text-fg-muted">
                {setup.realOrder ? `Pick ${setup.realOrder.indexOf(myTeam) + 1}` : `About pick ${fmt(expected)}`}
              </span>
            </div>
          )}
        </div>

        <ul className="space-y-1 rounded-lg border border-white/10 bg-white/5 p-4 text-sm text-fg-muted">
          <li>
            {setup.rounds} rounds, snake, {n} teams{setup.keepers.length ? `, ${setup.keepers.length} keepers in their keeper rounds` : ""}
            {saved ? ` (${saved} from your Keepers page, the rest each team's best projected keeper)` : setup.keepers.length ? " (each team's best projected keeper)" : ""}.
          </li>
          <li>
            Traded {setup.draftSeason} picks are in the right hands ({Object.keys(setup.pickOwners).length} moved).
          </li>
          <li>
            {setup.realOrder
              ? "Draft order from Sleeper."
              : "Draft order: each team's odds come from simulating the rest of the season, then your league's draft order rules (Prep > League rules). Every mock draws a new order."}
          </li>
          <li>
            Opponents draft with their own habits from {setup.historySeasons} past draft{setup.historySeasons === 1 ? "" : "s"} in this league.
          </li>
        </ul>

        <button onClick={start} className="rounded-md bg-accent-500 px-4 py-2 text-sm font-medium text-black hover:bg-accent-400">
          Start mock draft
        </button>
      </div>
    );
  }

  const myRoster = rosters[myTeam] ?? [];
  const top = rec?.results[0];
  const alt = rec?.results[1];
  const nextPick = rec?.nextPick;
  const picksAway = nextPick && pick ? picks.filter((p) => p.overall > pick.overall && p.overall < nextPick.overall && !p.keeper).length : 0;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-white/10 bg-white/5 px-4 py-2 text-sm">
        <span className="text-fg-muted">
          {complete
            ? "Draft complete."
            : `Pick ${pickLabel(pick!)} · ${pick!.teamId === myTeam && !pick!.keeper ? "You're on the clock" : `${teamName(pick!.teamId)} picking`}`}
          {" · "}You draft {ordinal(bySlot.indexOf(myTeam) + 1)}
        </span>
        <span className="flex gap-3">
          {!complete && !myTurn && (
            <button onClick={() => setFast(true)} className="text-xs text-accent-300 hover:underline">
              Skip to my pick
            </button>
          )}
          <button onClick={() => setPicks(null)} className="text-xs text-fg-subtle hover:text-fg-muted hover:underline">
            Start over
          </button>
        </span>
      </div>

      {myTurn && (
        <section className="rounded-xl border border-accent-500/30 bg-accent-500/5 p-4">
          <p className="text-xs uppercase tracking-wide text-accent-300/80">Pick recommendation · {pickLabel(pick!)}</p>
          {thinking || !top ? (
            <p className="mt-2 text-sm text-fg-muted">Playing out the rest of the draft for each option...</p>
          ) : (
            <>
              <div className="mt-1 flex flex-wrap items-center justify-between gap-3">
                <h2 className="text-lg font-semibold">
                  Take <PlayerName id={top.player.id} name={top.player.name} /> <span className="text-sm font-normal text-fg-subtle">{top.player.position} · {top.player.team ?? "FA"}</span>
                </h2>
                <button onClick={() => record(pick!, top.player, false)} className="rounded-md bg-accent-500 px-3 py-1.5 text-sm font-medium text-black hover:bg-accent-400">
                  Draft {top.player.name.split(" ").slice(-1)[0]}
                </button>
              </div>
              <ul className="mt-3 space-y-1.5 text-sm text-fg-muted">
                <li>
                  <b>Best finished roster.</b> Taking him now, your roster ends the draft at {fmt(top.finalScore)} pts/wk on average
                  {alt ? `, ${fmt(top.finalScore - alt.finalScore)} more than taking ${alt.player.name}` : ""}.
                </li>
                <li>
                  <b>Lineup impact.</b> He adds {fmt(top.impact)} pts/wk to your starting lineup right now.
                </li>
                {nextPick && top.survival !== null && (
                  <li>
                    <b>Why now.</b> {top.survival < 0.5 ? `Only ${pct(top.survival)} chance he's still there at your next pick.` : `He'd still be there at your next pick ${pct(top.survival)} of the time, but the rest of your roster comes out better taking him now.`}
                  </li>
                )}
              </ul>
              <div className="mt-3 grid gap-3 text-sm sm:grid-cols-3">
                <Info title="Next pick">
                  {nextPick ? `${pickLabel(nextPick)}, ${picksAway} picks away. ` : "This is your last pick. "}
                  {nextPick &&
                    rec!.results
                      .filter((r) => r !== top && r.survival !== null && r.survival >= 0.4)
                      .slice(0, 2)
                      .map((r) => `${r.player.name} (${pct(r.survival!)})`)
                      .join(", ")
                      .replace(/^(.+)$/, "Likely still there: $1.")}
                </Info>
                <Info title="Main risk">
                  In your worst 10% of draft outcomes this roster ends at {fmt(top.downside)} pts/wk ({fmt(top.finalScore - top.downside)} below average).
                </Info>
                <Info title="If he's gone">{alt ? `Take ${alt.player.name} (${alt.player.position}).` : "Take the best player left on the list."}</Info>
              </div>
              <div className="mt-4 overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="text-fg-subtle">
                    <tr>
                      <th className="py-1 pr-2">Option</th>
                      <th className="px-2 text-right">Roster at end</th>
                      <th className="px-2 text-right">Adds now</th>
                      <th className="px-2 text-right">There next pick</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {rec!.results.map((r, i) => (
                      <tr key={r.player.id} className="border-t border-white/10">
                        <td className="py-1.5 pr-2">
                          <b><PlayerName id={r.player.id} name={r.player.name} /></b> <span className="text-fg-subtle">{r.player.position}</span>
                        </td>
                        <td className="px-2 text-right">
                          {fmt(r.finalScore)}
                          {i > 0 && <span className="text-fg-subtle"> ({fmt(r.finalScore - top.finalScore)})</span>}
                        </td>
                        <td className="px-2 text-right">+{fmt(r.impact)}</td>
                        <td className="px-2 text-right">{r.survival === null ? "-" : pct(r.survival)}</td>
                        <td className="pl-2 text-right">
                          <button onClick={() => record(pick!, r.player, false)} className="rounded border border-white/10 px-2 py-0.5 hover:border-accent-400/60">
                            Draft
                          </button>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                <p className="mt-2 text-[11px] text-fg-subtle">
                  Each option was drafted and the rest of the draft played out {rec!.rollouts} times, with opponents picking by their habits. &quot;Roster at end&quot; is your best lineup&apos;s projected points per week plus a little credit for bench depth.
                </p>
              </div>
            </>
          )}
        </section>
      )}

      {complete && <Results setup={setup} rosters={rosters} myTeam={myTeam} teamName={teamName} />}

      <div className="grid gap-5 lg:grid-cols-[1fr_16rem]">
        <section className="rounded-xl border border-white/10 bg-white/5 p-4">
          <div className="mb-3 flex flex-wrap items-center gap-2">
            {TABS.map((t) => (
              <button key={t} onClick={() => setTab(t)} className={`rounded-md px-2 py-1 text-xs ${tab === t ? "bg-accent-500/20 text-accent-200" : "bg-white/5 text-fg-muted hover:text-white"}`}>
                {t}
              </button>
            ))}
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search players" className="ml-auto w-40 rounded-md border border-white/10 bg-black/30 px-2 py-1 text-xs outline-none" />
          </div>
          <table className="w-full text-left text-sm">
            <thead className="text-xs text-fg-subtle">
              <tr>
                <th className="w-10 py-1">Rk</th>
                <th>Player</th>
                <th className="text-right">Pts/G</th>
                <th className="hidden text-right sm:table-cell">Value</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {shown.map((p) => (
                <tr key={p.id} className="border-t border-white/10">
                  <td className="py-1.5 text-fg-subtle">{p.rank}</td>
                  <td>
                    <PlayerName id={p.id} name={p.name} /> <span className="text-xs text-fg-subtle">{p.position} · {p.team ?? "FA"}</span>
                    <PlayerTags player={p} />
                  </td>
                  <td className="text-right">{fmt(p.weekly)}</td>
                  <td className="hidden text-right text-fg-muted sm:table-cell">{p.value}</td>
                  <td className="pl-2 text-right">
                    {myTurn && (
                      <button onClick={() => record(pick!, p, false)} className="rounded border border-white/10 px-2 py-0.5 text-xs hover:border-accent-400/60">
                        Draft
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>

        <aside className="rounded-xl border border-white/10 bg-white/5 p-4 text-sm">
          <p className="text-xs uppercase tracking-wide text-fg-subtle">Your roster</p>
          <p className="mb-2 text-xs text-fg-subtle">{fmt(rosterScore(myRoster, setup.slots, setup.replacement))} pts/wk projected</p>
          {myRoster.length ? (
            <ul className="space-y-1">
              {myRoster.map((p) => (
                <li key={p.id} className="flex justify-between gap-2">
                  <span>
                    <PlayerName id={p.id} name={p.name} /> <span className="text-xs text-fg-subtle">{p.position}</span>
                  </span>
                  <span className="text-fg-subtle">{fmt(p.weekly)}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-fg-subtle">No players yet.</p>
          )}
        </aside>
      </div>

      <div className="overflow-x-auto rounded-lg border border-white/10">
        <table className="w-full text-left text-xs">
          <thead className="bg-white/5">
            <tr>
              <th className="sticky left-0 bg-black/60 px-2 py-2">Rd</th>
              {bySlot.map((t) => (
                <th key={t} className={`whitespace-nowrap px-2 py-2 ${t === myTeam ? "text-accent-300" : ""}`}>
                  {teamName(t)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {Array.from({ length: setup.rounds }, (_, r) => r + 1).map((round) => {
              const row = picks.filter((p) => p.round === round);
              const ordered = bySlot.map((t) => row.find((p) => p.original === t)!);
              return (
                <tr key={round} className="border-t border-white/10">
                  <td className="sticky left-0 bg-black/60 px-2 py-1.5 font-medium">{round}</td>
                  {ordered.map((p) => {
                    const m = made.get(p.overall);
                    const current = pick?.overall === p.overall;
                    return (
                      <td key={p.overall} className={`whitespace-nowrap px-2 py-1.5 ${current ? "bg-accent-500/15" : ""} ${p.teamId === myTeam ? "text-accent-200" : "text-fg-muted"}`}>
                        {m ? (
                          <>
                            <PlayerName id={m.player.id} name={m.player.name} />
                            {m.keeper && <span className="ml-1 text-warn-300">K</span>}
                          </>
                        ) : (
                          <span className="text-fg-subtle">{pickLabel(p)}</span>
                        )}
                        {p.teamId !== p.original && <span className="block text-[10px] text-fg-subtle">to {teamName(p.teamId)}</span>}
                      </td>
                    );
                  })}
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-fg-subtle">
        Player values use Sleeper&apos;s projections for this whole season in your scoring (points per game, and season points above a replacement starter at his position), the same numbers as Keeper Rankings and the trade calculator. Rookies join once they&apos;re in Sleeper&apos;s projections. K = keeper.
      </p>
    </div>
  );
}

function Info({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div className="rounded-lg border border-white/10 bg-black/20 p-3">
      <p className="text-xs uppercase tracking-wide text-fg-subtle">{title}</p>
      <p className="mt-1 text-fg-muted">{children}</p>
    </div>
  );
}

function Results({
  setup,
  rosters,
  myTeam,
  teamName,
}: {
  setup: DraftRoomSetup;
  rosters: Record<string, RoomPlayer[]>;
  myTeam: string;
  teamName: (id: string) => string;
}) {
  const table = setup.teams
    .map((t) => ({ id: t.id, score: rosterScore(rosters[t.id] ?? [], setup.slots, setup.replacement) }))
    .sort((a, b) => b.score - a.score);
  const mine = table.findIndex((r) => r.id === myTeam) + 1;
  return (
    <section className="rounded-xl border border-good-500/30 bg-good-500/10 p-4 text-sm">
      <p className="font-medium text-accent-200">
        Draft complete. Your roster ranks {ordinal(mine)} of {table.length} by projected points per week.
      </p>
      <ol className="mt-2 grid gap-x-6 gap-y-1 sm:grid-cols-2">
        {table.map((r, i) => (
          <li key={r.id} className={`flex justify-between ${r.id === myTeam ? "text-accent-200" : "text-fg-muted"}`}>
            <span>
              {i + 1}. {teamName(r.id)}
            </span>
            <span>{fmt(r.score)}</span>
          </li>
        ))}
      </ol>
    </section>
  );
}

function ordinal(n: number) {
  const s = ["th", "st", "nd", "rd"];
  const v = n % 100;
  return n + (s[(v - 20) % 10] || s[v] || s[0]);
}
