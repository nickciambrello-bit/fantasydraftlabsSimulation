"use client";

import { PlayerTags } from "@/components/player-tags";
import { readTargets, upcomingDraftSeason, type BreakoutTargets } from "@/lib/breakoutTargets";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { availabilityAtNextPick, postDraftOdds, recommendPick, rosterScore, starterImpact, targetAlerts, TARGET_REACH_LIMIT, type Availability, type Recommendation, type RoomPlayer } from "@fantasy-labs/engine";
import type { DraftRoomSetup } from "@/app/api/leagues/[id]/draft-room/route";
import type { DraftDiscovery } from "@/lib/draftDiscovery";
import { buildLiveState, buildPool, parseDraftId, rosterNeeds, slotFits, slotLabel, type LiveDraft, type LivePick, type LiveTradedPick } from "@/lib/liveDraft";
import { playRehearsal, rehearsalReport, type MyRehearsalPick, type RehearsalOpponents } from "@/lib/rehearsal";
import { PlayerName } from "@/components/player-card";

type Feed = { draft: LiveDraft; picks: LivePick[]; tradedPicks: LiveTradedPick[] };
type Rehearsal = { mine: Record<number, MyRehearsalPick>; opponents: RehearsalOpponents; attempt: number; clock: number; speed: number };

const TABS = ["ALL", "QB", "RB", "WR", "TE", "FLEX", "K", "DEF"] as const;
const fmt = (n: number) => (Math.round(n * 10) / 10).toFixed(1);
const pct = (p: number) => `${Math.round(p * 100)}%`;
const SLEEPER = "https://api.sleeper.app/v1/draft";

const cacheKey = (draftId: string) => `fdl-draft-feed-${draftId}`;
function saveFeed(draftId: string, feed: Feed) {
  try {
    localStorage.setItem(cacheKey(draftId), JSON.stringify({ at: Date.now(), feed }));
  } catch {
    // Storage full or blocked: the live copy still works.
  }
}
function cachedFeed(draftId: string): { at: number; feed: Feed } | null {
  try {
    const raw = localStorage.getItem(cacheKey(draftId));
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

/** A short beep through Web Audio (needs one tap first to be allowed). */
function beep(ctx: AudioContext | null) {
  if (!ctx) return;
  try {
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.15, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.5);
    o.connect(g).connect(ctx.destination);
    o.start();
    o.stop(ctx.currentTime + 0.5);
  } catch {
    // No sound available.
  }
}

async function loadFeed(draftId: string): Promise<Feed> {
  try {
    const get = (path: string) =>
      fetch(`${SLEEPER}/${draftId}${path}`, { cache: "no-store" }).then((r) => {
        if (!r.ok) throw new Error(String(r.status));
        return r.json();
      });
    const [draft, picks, tradedPicks] = await Promise.all([get(""), get("/picks"), get("/traded_picks").catch(() => [])]);
    if (!draft) throw new Error("no draft");
    return { draft, picks: picks ?? [], tradedPicks: tradedPicks ?? [] };
  } catch {
    // Browser couldn't reach Sleeper directly: go through our server.
    const res = await fetch(`/api/sleeper-draft/${draftId}`, { cache: "no-store" });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error ?? "Could not load the draft from Sleeper.");
    return data;
  }
}

// Draft day: follows the real Sleeper draft pick by pick (polling every few
// seconds), with the same Draft Room engine as the mock draft.
export default function LiveDraftClient({ leagueId, rankingSources }: { leagueId: string; rankingSources: { id: string; name: string }[] }) {
  const [rankingId, setRankingId] = useState("");
  const [setup, setSetup] = useState<DraftRoomSetup | null>(null);
  const [setupError, setSetupError] = useState<string | null>(null);
  const [discovery, setDiscovery] = useState<DraftDiscovery | null>(null);
  const [draftId, setDraftId] = useState("");
  const [pasted, setPasted] = useState("");
  const [feed, setFeed] = useState<Feed | null>(null);
  const [feedError, setFeedError] = useState<string | null>(null);
  const [updatedAt, setUpdatedAt] = useState<number | null>(null);
  const [now, setNow] = useState(Date.now());
  const [myTeamOverride, setMyTeamOverride] = useState("");
  const [upTo, setUpTo] = useState<number | null>(null);
  const [playing, setPlaying] = useState(false);
  const [tab, setTab] = useState<(typeof TABS)[number]>("ALL");
  const [search, setSearch] = useState("");
  const [rec, setRec] = useState<{ key: string; result: Recommendation } | null>(null);
  const [avail, setAvail] = useState<{ key: string; result: Availability } | null>(null);
  // On the clock: chance each starred target lasts to the pick after this one.
  const [targetAvail, setTargetAvail] = useState<{ key: string; result: Availability } | null>(null);
  const [alertsOn, setAlertsOn] = useState(false);
  const audio = useRef<AudioContext | null>(null);
  const alerted = useRef<string>("");
  // Dress rehearsal: you draft, everyone else repeats their real picks (or drafts by habit).
  const [reh, setReh] = useState<Rehearsal | null>(null);
  const [rehOptions, setRehOptions] = useState<{ opponents: RehearsalOpponents; clock: number; speed: number }>({ opponents: "real", clock: 60, speed: 400 });
  const [revealed, setRevealed] = useState(0);
  const turnStart = useRef<{ overall: number; at: number } | null>(null);

  // League setup: player values, keepers, manager habits (same as the mock draft).
  useEffect(() => {
    setSetup(null);
    setSetupError(null);
    fetch(`/api/leagues/${leagueId}/draft-room${rankingId ? `?rankings=${rankingId}` : ""}`)
      .then(async (res) => {
        const data = await res.json();
        if (!res.ok) throw new Error(data.error ?? "Could not load your league.");
        setSetup(data);
      })
      .catch((e) => setSetupError(e.message));
  }, [leagueId, rankingId]);

  // Which Sleeper drafts this league has: pick the live or upcoming one, else the latest finished one.
  useEffect(() => {
    fetch(`/api/leagues/${leagueId}/live-draft`)
      .then((r) => r.json())
      .then((d: DraftDiscovery) => {
        if (!d?.drafts) return;
        setDiscovery(d);
        const live = d.drafts.find((x) => x.status === "drafting" || x.status === "paused") ?? d.drafts.find((x) => x.status === "pre_draft") ?? d.drafts[0];
        setDraftId((cur) => cur || live?.draftId || "");
      })
      .catch(() => setDiscovery({ leagueIds: [], drafts: [] }));
  }, [leagueId]);

  // Poll Sleeper: every 3 seconds while picks are being made, every 15 before it starts or while paused.
  const status = feed?.draft.draft_id === draftId ? feed.draft.status : null;
  const refresh = useCallback(async () => {
    if (!draftId) return;
    try {
      const f = await loadFeed(draftId);
      setFeed(f);
      setFeedError(null);
      setUpdatedAt(Date.now());
      saveFeed(draftId, f);
    } catch (e: any) {
      // Keep showing the last board we had; say the connection dropped.
      setFeedError(navigator.onLine === false ? "No connection. Showing the board as of your last update; it catches up when you're back online." : e.message);
    }
  }, [draftId]);
  useEffect(() => {
    // Start from the copy saved on this device (works with a bad signal), then catch up.
    const cached = draftId ? cachedFeed(draftId) : null;
    setFeed(cached?.feed ?? null);
    setUpdatedAt(cached?.at ?? null);
    setUpTo(null);
    setPlaying(false);
    setReh(null);
    refresh();
  }, [refresh, draftId]);
  // Phones pause timers in the background: catch up as soon as the page is visible or back online.
  useEffect(() => {
    const now = () => document.visibilityState === "visible" && refresh();
    document.addEventListener("visibilitychange", now);
    window.addEventListener("online", now);
    return () => {
      document.removeEventListener("visibilitychange", now);
      window.removeEventListener("online", now);
    };
  }, [refresh]);
  const [targets, setTargets] = useState<BreakoutTargets>({});
  useEffect(() => setTargets(readTargets(leagueId, upcomingDraftSeason())), [leagueId]);
  useEffect(() => {
    try {
      setAlertsOn(localStorage.getItem("fdl-draft-alerts") === "on");
    } catch {
      // ignore
    }
  }, []);
  useEffect(() => {
    if (!draftId || status === "complete") return;
    const ms = status === "drafting" ? 3000 : 15000;
    const t = setInterval(refresh, ms);
    return () => clearInterval(t);
  }, [draftId, status, refresh]);
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);

  const pool = useMemo(() => (setup ? buildPool(setup) : []), [setup]);
  const baseState = useMemo(() => {
    if (!setup || !feed || feed.draft.draft_id !== draftId) return null;
    return buildLiveState({
      setup,
      draft: feed.draft,
      picks: feed.picks,
      tradedPicks: feed.tradedPicks,
      pool,
      leagueIds: discovery?.leagueIds.length ? discovery.leagueIds : [setup.sleeperLeagueId],
      userTeam: myTeamOverride || null,
      upTo,
    });
  }, [setup, feed, draftId, pool, discovery, myTeamOverride, upTo]);

  // Dress rehearsal: the draft played forward from your picks so far, revealed one pick at a time.
  const leagueIds = discovery?.leagueIds.length ? discovery.leagueIds : setup ? [setup.sleeperLeagueId] : [];
  const rehTeam = reh ? myTeamOverride || baseState?.userTeam || null : null;
  const rehRun = useMemo(() => {
    if (!reh || !rehTeam || !setup || !feed || feed.draft.draft_id !== draftId) return null;
    return playRehearsal({
      setup,
      draft: feed.draft,
      realPicks: feed.picks,
      tradedPicks: feed.tradedPicks,
      pool,
      leagueIds,
      myTeam: rehTeam,
      mine: reh.mine,
      opponents: reh.opponents,
      profiles: setup.profiles,
      seed: `${draftId}|${reh.attempt}`,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [reh, rehTeam, setup, feed, draftId, pool, discovery]);
  const rehLast = useMemo(() => (rehRun ? Math.max(0, ...rehRun.picks.filter((p) => !p.is_keeper).map((p) => p.pick_no)) : 0), [rehRun]);
  const state = useMemo(() => {
    if (!rehRun || !setup || !feed) return baseState;
    if (revealed >= rehLast) return rehRun.state;
    return buildLiveState({ setup, draft: { ...feed.draft, status: "drafting" }, picks: rehRun.picks, tradedPicks: feed.tradedPicks, pool, leagueIds, userTeam: rehTeam, upTo: revealed });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rehRun, revealed, rehLast, baseState, setup, feed, pool, rehTeam]);
  const rehDone = !!rehRun && rehRun.done && revealed >= rehLast;

  const replay = feed?.draft.status === "complete" && !reh;
  const lastPickNo = useMemo(() => Math.max(0, ...(feed?.picks ?? []).filter((p) => !p.is_keeper).map((p) => p.pick_no)), [feed]);

  // Replay a finished draft one pick at a time, to practise before the real one.
  useEffect(() => {
    if (!playing || upTo == null) return;
    if (upTo >= lastPickNo) {
      setPlaying(false);
      return;
    }
    const mineNext = state?.onClock && state.onClock.teamId === state.userTeam;
    if (mineNext || !state?.onClock) {
      setPlaying(false);
      return;
    }
    const next = state.onClock.overall;
    const t = setTimeout(() => setUpTo(next), 900);
    return () => clearTimeout(t);
  }, [playing, upTo, lastPickNo, state]);

  const userTeam = state?.userTeam ?? null;
  const onClock = state?.onClock ?? null;
  const myTurn = !!onClock && !!userTeam && onClock.teamId === userTeam;
  const key = state ? `${draftId}|${rankingId}|${userTeam}|${state.made.size}|${state.remaining.length}|${reh ? `r${reh.attempt}` : ""}` : "";
  const live = (feed?.draft.status === "drafting" && upTo == null && !reh) || (!!reh && !rehDone);
  const myNextIndex = state && userTeam ? state.remaining.findIndex((p) => p.teamId === userTeam) : -1;

  // "You're up soon": sound, buzz, a notification if the page is in the background, and the tab title.
  useEffect(() => {
    if (!alertsOn || !live || myNextIndex < 0 || myNextIndex > 2 || !state) return;
    const pick = state.remaining[myNextIndex];
    const id = `${draftId}|${pick.overall}|${myNextIndex === 0 ? "now" : "soon"}`;
    if (alerted.current === id) return;
    alerted.current = id;
    const text = myNextIndex === 0 ? "You're on the clock" : `You're up in ${myNextIndex} pick${myNextIndex === 1 ? "" : "s"}`;
    beep(audio.current);
    try {
      navigator.vibrate?.(myNextIndex === 0 ? [300, 120, 300] : [200]);
    } catch {
      // no vibration
    }
    try {
      if (document.visibilityState !== "visible" && "Notification" in window && Notification.permission === "granted") new Notification("Draft day", { body: text });
    } catch {
      // no notifications
    }
  }, [alertsOn, live, myNextIndex, state, draftId]);
  useEffect(() => {
    const base = "Draft day";
    document.title = live && myNextIndex === 0 ? `(Your pick!) ${base}` : live && myNextIndex > 0 && myNextIndex <= 2 ? `(Up in ${myNextIndex}) ${base}` : base;
  }, [live, myNextIndex]);
  const toggleAlerts = async () => {
    const next = !alertsOn;
    setAlertsOn(next);
    try {
      localStorage.setItem("fdl-draft-alerts", next ? "on" : "off");
    } catch {
      // ignore
    }
    if (next) {
      try {
        const Ctx = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
        if (Ctx && !audio.current) audio.current = new Ctx();
        await audio.current?.resume();
        beep(audio.current);
      } catch {
        // no sound
      }
      try {
        if ("Notification" in window && Notification.permission === "default") await Notification.requestPermission();
      } catch {
        // no notifications
      }
    }
  };

  // Your turn: play out the rest of the draft for each option. Otherwise: who's likely still there at your next pick.
  useEffect(() => {
    if (!setup || !state || !userTeam || !onClock) return;
    const t = setTimeout(() => {
      const profiles = state.inLeague ? setup.profiles : {};
      if (myTurn) {
        const result = recommendPick({
          available: state.available,
          rosters: state.rosters,
          picks: state.remaining,
          userTeam,
          profiles,
          slots: setup.slots,
          rounds: state.board.length / Math.max(1, state.bySlot.length),
          replacement: setup.replacement,
          rollouts: 30,
          seed: key,
        });
        setRec({ key, result });
      }
      const a = availabilityAtNextPick({
        available: state.available,
        rosters: state.rosters,
        picks: state.remaining,
        userTeam,
        profiles,
        rounds: state.board.length / Math.max(1, state.bySlot.length),
        rollouts: 200,
        seed: key,
      });
      setAvail({ key, result: a });
      const starred = state.available.filter((p) => targets[p.sleeper_player_id ?? p.id]);
      if (myTurn && starred.length) {
        setTargetAvail({
          key,
          result: availabilityAtNextPick({
            available: state.available,
            rosters: state.rosters,
            picks: state.remaining.slice(1),
            userTeam,
            profiles,
            rounds: state.board.length / Math.max(1, state.bySlot.length),
            rollouts: 200,
            seed: `${key}|targets`,
          }),
        });
      }
    }, 30);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, myTurn, targets]);

  const n = state?.bySlot.length ?? 12;
  const teamName = (id: string) => {
    if (id === userTeam) return "You";
    if (id.startsWith("slot-")) return `Slot ${id.slice(5)}`;
    return setup?.teams.find((t) => t.id === id)?.name ?? `Team ${id}`;
  };
  const pickLabel = (p: { round: number; overall: number }) => `${p.round}.${String(p.overall - (p.round - 1) * n).padStart(2, "0")}`;

  const myRoster = (userTeam && state?.rosters[userTeam]) || [];
  const needs = setup ? rosterNeeds(myRoster, setup.slots) : [];
  const needPositions = new Set(needs.flatMap((s) => [...slotFits(s)]));
  const chance = avail?.key === key ? avail.result.chance : null;

  const shown = useMemo(() => {
    if (!state) return [];
    const q = search.trim().toLowerCase();
    return state.available
      .filter((p) => tab === "ALL" || (tab === "FLEX" ? ["RB", "WR", "TE"].includes(p.position ?? "") : p.position === tab))
      .filter((p) => !q || p.name.toLowerCase().includes(q))
      .slice(0, 40);
  }, [state, tab, search]);
  const impact = (p: RoomPlayer) => (setup ? starterImpact(p, myRoster, setup.slots, setup.replacement) : 0);

  const finished = !!feed && feed.draft.status === "complete" && upTo == null && !reh;
  const outlook = useMemo(
    () =>
      finished && state && setup
        ? postDraftOdds(state.rosters, setup.slots, { ...(setup.season ?? {}), sims: 2000, seed: draftId })
        : null,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [finished, key, setup]
  );

  // Rehearsal: reveal the other teams' picks one at a time, at the chosen speed.
  useEffect(() => {
    if (!rehRun || !reh || revealed >= rehLast) return;
    if (reh.speed === 0) {
      setRevealed(rehLast);
      return;
    }
    const next = state?.onClock?.overall ?? rehLast;
    const t = setTimeout(() => setRevealed(Math.min(rehLast, next)), reh.speed);
    return () => clearTimeout(t);
  }, [rehRun, reh, revealed, rehLast, state]);

  const rehMyTurn = !!reh && myTurn && !!onClock && revealed >= rehLast;
  useEffect(() => {
    if (rehMyTurn && onClock && turnStart.current?.overall !== onClock.overall) turnStart.current = { overall: onClock.overall, at: Date.now() };
  }, [rehMyTurn, onClock]);
  const secondsUsed = rehMyTurn && onClock && turnStart.current?.overall === onClock.overall ? Math.max(0, Math.floor((now - turnStart.current.at) / 1000)) : 0;
  const clockLeft = reh && reh.clock > 0 && rehMyTurn ? Math.max(0, reh.clock - secondsUsed) : null;

  const draftPlayer = useCallback(
    (playerId: string, timedOut = false) => {
      if (!reh || !onClock || !rehMyTurn) return;
      const seconds = turnStart.current?.overall === onClock.overall ? Math.round((Date.now() - turnStart.current.at) / 1000) : 0;
      const coach = rec?.key === key ? rec.result.results[0]?.player ?? null : null;
      setReh({
        ...reh,
        mine: { ...reh.mine, [onClock.overall]: { playerId, coachTopId: coach?.id ?? null, coachTopName: coach?.name ?? null, seconds: timedOut && reh.clock ? reh.clock : seconds, timedOut } },
      });
      setRevealed(onClock.overall);
    },
    [reh, onClock, rehMyTurn, rec, key]
  );
  // Pick clock ran out: like Sleeper's autopick, take the coach's top pick (or the best player left).
  useEffect(() => {
    if (clockLeft !== 0 || !state) return;
    const coach = rec?.key === key ? rec.result.results[0]?.player : null;
    const pick = coach ?? state.available[0];
    if (pick) draftPlayer(pick.id, true);
  }, [clockLeft, state, rec, key, draftPlayer]);

  const startRehearsal = (attempt = 1) => {
    setUpTo(null);
    setPlaying(false);
    setRevealed(0);
    turnStart.current = null;
    const opponents = feed?.draft.status === "complete" ? rehOptions.opponents : "habits";
    setReh({ mine: {}, attempt, opponents, clock: rehOptions.clock, speed: rehOptions.speed });
  };

  const report = useMemo(() => {
    if (!rehDone || !rehRun || !reh || !rehTeam || !setup || !feed) return null;
    const realState =
      feed.draft.status === "complete"
        ? buildLiveState({ setup, draft: feed.draft, picks: feed.picks, tradedPicks: feed.tradedPicks, pool, leagueIds, userTeam: rehTeam })
        : null;
    return rehearsalReport({ run: rehRun, realState, myTeam: rehTeam, mine: reh.mine, slots: setup.slots, replacement: setup.replacement, season: setup.season, seed: draftId });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rehDone, rehRun]);

  if (setupError) return <p className="rounded-lg border border-bad-500/30 bg-bad-500/10 p-4 text-sm text-bad-200">{setupError}</p>;

  const nextMine = avail?.key === key ? avail.result.pick : null;
  const picksAway = avail?.key === key ? avail.result.picksBefore : 0;
  const likely = chance
    ? state!.available
        .slice(0, 60)
        .map((p) => ({ p, c: chance.get(p.id) ?? 0, fit: impact(p) }))
        .filter((x) => x.c >= 0.5)
        .sort((a, b) => b.fit - a.fit)
        .slice(0, 5)
    : [];
  const atRisk = chance
    ? state!.available
        .slice(0, 40)
        .map((p) => ({ p, c: chance.get(p.id) ?? 0, fit: impact(p) }))
        .filter((x) => x.c < 0.5 && x.fit > 0.5)
        .sort((a, b) => b.fit - a.fit)
        .slice(0, 3)
    : [];
  const decision = myTurn ? onClock : nextMine;
  const laterPick = myTurn && state && userTeam ? state.remaining.slice(1).find((p) => p.teamId === userTeam) ?? null : nextMine;
  const alerts =
    state && decision && Object.keys(targets).length
      ? targetAlerts({
          available: state.available,
          targetIds: new Set(Object.keys(targets)),
          decisionPick: decision.overall,
          onClock: myTurn,
          hasLaterPick: !!laterPick,
          lasts: myTurn ? (targetAvail?.key === key ? targetAvail.result.chance : null) : chance,
        })
      : [];
  const top = rec?.key === key ? rec.result.results[0] : null;
  const alt = rec?.key === key ? rec.result.results[1] : null;

  const phoneLikely = likely.slice(0, 2).map((x) => x.p.name);
  return (
    <div className="space-y-5 pb-28 sm:pb-0">
      <div className="grid gap-4 rounded-lg border border-white/10 bg-white/5 p-4 sm:grid-cols-2 lg:grid-cols-3">
        <label className="text-sm">
          <span className="mb-1 block text-fg-muted">Sleeper draft</span>
          <select value={draftId} onChange={(e) => setDraftId(e.target.value)} className="w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 outline-none">
            {!discovery && <option value="">Finding your league&apos;s drafts...</option>}
            {discovery && !discovery.drafts.length && !draftId && <option value="">No drafts found in Sleeper yet</option>}
            {discovery?.drafts.map((d) => (
              <option key={d.draftId} value={d.draftId}>
                {d.label}
              </option>
            ))}
            {draftId && !discovery?.drafts.some((d) => d.draftId === draftId) && <option value={draftId}>Pasted draft {draftId.slice(-6)}</option>}
          </select>
          <span className="mt-2 flex gap-2">
            <input
              value={pasted}
              onChange={(e) => setPasted(e.target.value)}
              placeholder="Or paste a Sleeper draft link (a mock works too)"
              className="min-w-0 flex-1 rounded-md border border-white/10 bg-black/30 px-2 py-1 text-xs outline-none"
            />
            <button
              onClick={() => {
                const id = parseDraftId(pasted);
                if (id) {
                  setDraftId(id);
                  setMyTeamOverride("");
                  setPasted("");
                }
              }}
              className="rounded-md border border-white/10 px-2 py-1 text-xs hover:border-accent-400/60"
            >
              Follow
            </button>
          </span>
        </label>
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
          <select
            value={myTeamOverride || userTeam || ""}
            onChange={(e) => setMyTeamOverride(e.target.value)}
            className="w-full rounded-md border border-white/10 bg-black/30 px-3 py-2 outline-none"
            disabled={!state}
          >
            {!userTeam && <option value="">Pick your team</option>}
            {(state?.bySlot ?? []).map((t, i) => (
              <option key={t} value={t}>
                Slot {i + 1}: {t.startsWith("slot-") ? `Slot ${i + 1}` : setup?.teams.find((x) => x.id === t)?.name ?? t}
              </option>
            ))}
          </select>
        </label>
      </div>

      {feedError && <p className="rounded-lg border border-bad-500/30 bg-bad-500/10 p-3 text-sm text-bad-200">{feedError}</p>}
      {(!setup || (draftId && !state && !feedError)) && <p className="text-sm text-fg-subtle">Loading your league and the Sleeper draft...</p>}
      {discovery && !discovery.drafts.length && !draftId && (
        <p className="rounded-lg border border-white/10 bg-white/5 p-4 text-sm text-fg-muted">
          Sleeper hasn&apos;t set up a draft for this league yet. Once your commissioner creates next season&apos;s draft, it shows up here by itself. To
          try Draft day now, start a mock draft in the Sleeper app and paste its link above.
        </p>
      )}

      {state && setup && feed && (
        <>
          <StatusBar
            draft={reh ? { ...feed.draft, status: rehDone ? "complete" : "drafting" } : feed.draft}
            rehearsal={!!reh}
            clockLeft={clockLeft}
            replay={replay}
            upTo={upTo}
            onClock={onClock}
            myTurn={myTurn}
            label={onClock ? pickLabel(onClock) : ""}
            teamName={teamName}
            secondsAgo={updatedAt ? Math.max(0, Math.round((now - updatedAt) / 1000)) : null}
            made={state.made.size}
            total={state.board.length}
          />

          {!replay && (
            <div className="flex flex-wrap items-center gap-2 text-xs text-fg-subtle">
              <button
                onClick={toggleAlerts}
                className={`rounded-md border px-3 py-1.5 ${alertsOn ? "border-accent-400/60 bg-accent-500/15 text-accent-200" : "border-white/10 hover:border-accent-400/60"}`}
                aria-pressed={alertsOn}
              >
                {alertsOn ? "Alerts on: sound and buzz when you're 2 picks away" : "Alert me when I'm 2 picks away"}
              </button>
              <span>Leave this page open; if your signal drops it keeps the last board and catches up when you&apos;re back.</span>
            </div>
          )}

          {finished && outlook && state.inLeague && outlook.length > 0 && (
            <section className="rounded-xl border border-white/10 bg-white/5 p-4 text-sm">
              <p className="text-xs uppercase tracking-wide text-fg-subtle">After the draft</p>
              <h2 className="mt-1 text-lg font-semibold">
                {(() => {
                  const mine = outlook.find((o) => o.teamId === userTeam);
                  const rank = mine ? outlook.findIndex((o) => o.teamId === userTeam) + 1 : 0;
                  return mine
                    ? `You come out of the draft ${rank === 1 ? "as the title favorite" : `with the ${rank}${rank === 2 ? "nd" : rank === 3 ? "rd" : "th"}-best title odds`} (${fmt(mine.titlePct)}%).`
                    : "Every team's title odds from the rosters it drafted.";
                })()}
              </h2>
              <div className="mt-3 overflow-x-auto">
                <table className="w-full text-left text-sm">
                  <thead className="text-xs text-fg-subtle">
                    <tr>
                      <th className="py-1">Team</th>
                      <th className="text-right">Starters pts/wk</th>
                      <th className="text-right">Playoffs</th>
                      <th className="text-right">Title</th>
                    </tr>
                  </thead>
                  <tbody>
                    {outlook.map((o) => (
                      <tr key={o.teamId} className={`border-t border-white/10 ${o.teamId === userTeam ? "text-accent-200" : ""}`}>
                        <td className="py-1.5">{teamName(o.teamId)}</td>
                        <td className="text-right">{fmt(o.weekly)}</td>
                        <td className="text-right">{Math.round(o.playoffPct)}%</td>
                        <td className="text-right">{fmt(o.titlePct)}%</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="mt-2 text-[11px] text-fg-subtle">
                2,000 simulated seasons with these rosters as drafted (each player at his projected points per game, your league&apos;s playoff size and
                rules), instead of letter grades. No injuries, byes or waiver moves, so treat it as a rough first look: preseason projections only explain
                part of how a season goes.
              </p>
            </section>
          )}

          {!state.orderSet && (
            <p className="rounded-lg border border-warn-500/30 bg-warn-500/5 p-3 text-sm text-warn-100">
              Sleeper doesn&apos;t have the draft order yet, so teams show as slots and keepers can&apos;t be placed. Once your commissioner sets the order,
              this page fills in by itself.
            </p>
          )}

          {!reh && userTeam && (feed.draft.status === "complete" || feed.draft.status === "pre_draft") && (
            <section className="rounded-xl border border-accent-500/30 bg-accent-500/5 p-4 text-sm">
              <p className="text-xs uppercase tracking-wide text-accent-300/80">Draft-night dress rehearsal</p>
              <h2 className="mt-1 text-lg font-semibold">Practise the whole draft here before the real one</h2>
              <p className="mt-1 text-fg-muted">
                You draft for {teamName(userTeam) === "You" ? "your team" : teamName(userTeam)} with the coach beside you, just like draft night.{" "}
                {feed.draft.status === "complete"
                  ? "The other teams repeat what they really took in this draft; if you grab one of their players, that manager picks by their usual habits instead."
                  : "The other teams draft by their managers' real habits from past drafts, with expected keepers held in their rounds."}{" "}
                At the end you see how your roster compares{feed.draft.status === "complete" ? " with the one you really drafted" : ""}.
              </p>
              <div className="mt-3 flex flex-wrap items-end gap-3">
                {feed.draft.status === "complete" && (
                  <label className="text-xs">
                    <span className="mb-1 block text-fg-subtle">Other teams</span>
                    <select
                      value={rehOptions.opponents}
                      onChange={(e) => setRehOptions({ ...rehOptions, opponents: e.target.value as RehearsalOpponents })}
                      className="rounded-md border border-white/10 bg-black/30 px-2 py-1.5 outline-none"
                    >
                      <option value="real">Make their real picks</option>
                      <option value="habits">Draft by their habits (a new draft)</option>
                    </select>
                  </label>
                )}
                <label className="text-xs">
                  <span className="mb-1 block text-fg-subtle">Your pick clock</span>
                  <select value={rehOptions.clock} onChange={(e) => setRehOptions({ ...rehOptions, clock: Number(e.target.value) })} className="rounded-md border border-white/10 bg-black/30 px-2 py-1.5 outline-none">
                    <option value={0}>No clock</option>
                    <option value={30}>30 seconds</option>
                    <option value={60}>1 minute</option>
                    <option value={90}>90 seconds</option>
                    <option value={120}>2 minutes</option>
                  </select>
                </label>
                <label className="text-xs">
                  <span className="mb-1 block text-fg-subtle">Other teams&apos; picks</span>
                  <select value={rehOptions.speed} onChange={(e) => setRehOptions({ ...rehOptions, speed: Number(e.target.value) })} className="rounded-md border border-white/10 bg-black/30 px-2 py-1.5 outline-none">
                    <option value={0}>Instant</option>
                    <option value={400}>Quick</option>
                    <option value={2000}>Draft-night pace</option>
                  </select>
                </label>
                <button onClick={() => startRehearsal(1)} className="rounded-md bg-accent-500 px-4 py-1.5 text-sm font-medium text-black hover:bg-accent-400">
                  Start the rehearsal
                </button>
              </div>
              <p className="mt-2 text-[11px] text-fg-subtle">
                Not your team? Change &quot;Your team&quot; above first. If the clock runs out, the coach&apos;s top pick is made for you, like Sleeper&apos;s autopick.
                Nothing is sent to Sleeper.
              </p>
            </section>
          )}

          {reh && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-accent-500/30 bg-accent-500/5 px-4 py-2 text-sm">
              <span className="mr-auto text-fg-muted">
                {rehDone
                  ? "Rehearsal over. Your scorecard is below."
                  : rehMyTurn
                    ? "Your pick: tap Draft next to a player."
                    : `Other teams picking${reh.opponents === "real" ? " (their real picks)" : " (by their habits)"}...`}
                {rehRun && rehRun.changed.length > 0 && (
                  <span className="ml-1 text-xs text-fg-subtle">
                    {rehRun.changed.length} team{rehRun.changed.length === 1 ? "" : "s"} had to change {rehRun.changed.length === 1 ? "its" : "their"} pick because of yours.
                  </span>
                )}
              </span>
              {!rehDone && reh.speed > 0 && revealed < rehLast && (
                <button onClick={() => setRevealed(rehLast)} className="rounded-md border border-accent-400/40 px-3 py-1 text-xs">
                  Skip to my pick
                </button>
              )}
              <button onClick={() => startRehearsal(reh.attempt + 1)} className="rounded-md border border-accent-400/40 px-3 py-1 text-xs">
                Start over
              </button>
              <button onClick={() => setReh(null)} className="rounded-md border border-white/10 px-3 py-1 text-xs">
                End rehearsal
              </button>
            </div>
          )}

          {rehDone && report && reh && (
            <RehearsalScorecard
              report={report}
              mine={reh.mine}
              realPicks={feed.draft.status === "complete" ? feed.picks : []}
              nameOf={(id) => pool.find((p) => p.id === id)?.name ?? null}
              label={(overall) => pickLabel({ round: Math.ceil(overall / n), overall })}
              onAgain={() => startRehearsal(reh.attempt + 1)}
              hasReal={feed.draft.status === "complete"}
            />
          )}

          {replay && (
            <div className="flex flex-wrap items-center gap-2 rounded-lg border border-info-500/30 bg-info-500/5 px-4 py-2 text-sm text-info-100">
              <span className="mr-auto">
                Practice: replay this finished draft pick by pick. Player values are this year&apos;s, so treat the advice as a dry run.
              </span>
              {upTo == null ? (
                <button onClick={() => setUpTo(0)} className="rounded-md bg-info-500 px-3 py-1 text-xs font-medium text-black hover:bg-info-400">
                  Start replay
                </button>
              ) : (
                <>
                  <button
                    onClick={() => {
                      if (playing) return setPlaying(false);
                      if (myTurn && onClock) setUpTo(onClock.overall);
                      setPlaying(true);
                    }}
                    className="rounded-md bg-info-500 px-3 py-1 text-xs font-medium text-black hover:bg-info-400">
                    {playing ? "Pause" : myTurn ? "Continue past my pick" : "Play to my next pick"}
                  </button>
                  <button onClick={() => onClock && setUpTo(onClock.overall)} className="rounded-md border border-info-400/40 px-3 py-1 text-xs">
                    Next pick
                  </button>
                  <button
                    onClick={() => {
                      setUpTo(null);
                      setPlaying(false);
                    }}
                    className="rounded-md border border-info-400/40 px-3 py-1 text-xs"
                  >
                    Show final board
                  </button>
                </>
              )}
            </div>
          )}

          {alerts.length > 0 && decision && (
            <section className="rounded-xl border border-warn-500/30 bg-warn-500/5 p-4 text-sm">
              <p className="text-xs uppercase tracking-wide text-warn-300/90">
                ★ Breakout targets in range of {myTurn ? "this pick" : "your next pick"} · {pickLabel(decision)}
              </p>
              <ul className="mt-2 space-y-1.5">
                {alerts.map((a) => (
                  <li key={a.id} className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span>
                      <b><PlayerName id={a.id} name={a.name} /></b> <span className="text-xs text-fg-subtle">{a.position} · board #{a.rank}</span>
                      {targets[a.targetId]?.note ? <span className="ml-1 text-xs text-fg-muted">“{targets[a.targetId].note}”</span> : null}
                    </span>
                    <span className={a.verdict === "take-now" ? "font-medium text-warn-300" : a.verdict === "can-wait" ? "text-good-300" : "text-fg-muted"}>
                      {a.verdict === "watch"
                        ? `${a.lasts === null ? "-" : pct(a.lasts)} chance he's there at your pick${a.reach > 0 ? ` (${a.reach} picks early)` : ""}`
                        : a.verdict === "can-wait"
                          ? `Can wait: ${pct(a.lasts ?? 0)} he lasts to ${laterPick ? pickLabel(laterPick) : "your next pick"}`
                          : !laterPick
                            ? "Take now: your last pick"
                            : a.lasts === null
                              ? "Working out if he lasts..."
                              : `Consider now: only ${pct(a.lasts)} he lasts to ${pickLabel(laterPick)}${a.reach > 0 ? ` (${a.reach} picks early)` : ""}`}
                    </span>
                  </li>
                ))}
              </ul>
              <p className="mt-2 text-xs text-fg-subtle">
                Shows players you starred on the Breakout shortlist once they&apos;re within {TARGET_REACH_LIMIT} picks of your pick. Use it as a tie-breaker: young starters hit about 1 in 5, so only reach a few picks.
              </p>
            </section>
          )}

          {myTurn && (
            <section className="rounded-xl border border-accent-500/30 bg-accent-500/5 p-4">
              <p className="text-xs uppercase tracking-wide text-accent-300/80">You&apos;re on the clock · {pickLabel(onClock!)}</p>
              {!top ? (
                <p className="mt-2 text-sm text-fg-muted">Playing out the rest of the draft for each option...</p>
              ) : (
                <>
                  <h2 className="mt-1 flex flex-wrap items-center gap-2 text-lg font-semibold">
                    <span>
                      Take <PlayerName id={top.player.id} name={top.player.name} /> <span className="text-sm font-normal text-fg-subtle">{top.player.position} · {top.player.team ?? "FA"}</span>
                    </span>
                    {rehMyTurn && (
                      <button onClick={() => draftPlayer(top.player.id)} className="rounded-md bg-accent-500 px-3 py-1 text-sm font-medium text-black hover:bg-accent-400">
                        Draft him
                      </button>
                    )}
                  </h2>
                  <ul className="mt-2 space-y-1.5 text-sm text-fg-muted">
                    <li>
                      <b>Best finished roster.</b> Taking him now, your roster ends the draft at {fmt(top.finalScore)} pts/wk on average
                      {alt ? `, ${fmt(top.finalScore - alt.finalScore)} more than taking ${alt.player.name}` : ""}.
                    </li>
                    <li>
                      <b>Lineup impact.</b> He adds {fmt(top.impact)} pts/wk to your starting lineup right now.
                    </li>
                    {top.survival !== null && (
                      <li>
                        <b>Why now.</b>{" "}
                        {top.survival < 0.5
                          ? `Only ${pct(top.survival)} chance he's still there at your next pick.`
                          : `He'd still be there at your next pick ${pct(top.survival)} of the time, but the rest of your roster comes out better taking him now.`}
                      </li>
                    )}
                  </ul>
                  <div className="mt-3 overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="text-fg-subtle">
                        <tr>
                          <th className="py-1 pr-2">Option</th>
                          <th className="px-2 text-right">Roster at end</th>
                          <th className="px-2 text-right">Adds now</th>
                          <th className="px-2 text-right">There next pick</th>
                          {rehMyTurn && <th />}
                        </tr>
                      </thead>
                      <tbody>
                        {rec!.result.results.map((r, i) => (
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
                            {rehMyTurn && (
                              <td className="pl-2 text-right">
                                <button onClick={() => draftPlayer(r.player.id)} className="rounded border border-accent-400/50 px-2 py-0.5 text-accent-200 hover:bg-accent-500/15">
                                  Draft
                                </button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                    <p className="mt-2 text-[11px] text-fg-subtle">
                      {reh ? "Rehearsal: tap Draft on any option, or on anyone in Best available below." : "Make the pick in the Sleeper app; this page picks it up within a few seconds."} Each option was drafted and the rest of the draft
                      played out {rec!.result.rollouts} times with opponents picking by their habits.
                    </p>
                  </div>
                </>
              )}
            </section>
          )}

          {!myTurn && onClock && userTeam && (
            <section className="rounded-xl border border-white/10 bg-white/5 p-4 text-sm">
              {!avail || avail.key !== key ? (
                <p className="text-fg-muted">Working out who&apos;s likely to be there at your next pick...</p>
              ) : !nextMine ? (
                <p className="text-fg-muted">You have no picks left in this draft.</p>
              ) : (
                <>
                  <p className="text-xs uppercase tracking-wide text-fg-subtle">Your next pick</p>
                  <p className="mt-1 text-base font-semibold">
                    {pickLabel(nextMine)} · {picksAway} pick{picksAway === 1 ? "" : "s"} away
                  </p>
                  <div className="mt-3 grid gap-3 sm:grid-cols-2">
                    <div className="rounded-lg border border-white/10 bg-black/20 p-3">
                      <p className="text-xs uppercase tracking-wide text-fg-subtle">Likely still there, best fit first</p>
                      <ul className="mt-1 space-y-1">
                        {likely.map(({ p, c, fit }) => (
                          <li key={p.id} className="flex justify-between gap-2">
                            <span>
                              <PlayerName id={p.id} name={p.name} /> <span className="text-xs text-fg-subtle">{p.position}</span>
                            </span>
                            <span className="text-fg-muted">
                              {pct(c)} · +{fmt(fit)}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>
                    <div className="rounded-lg border border-white/10 bg-black/20 p-3">
                      <p className="text-xs uppercase tracking-wide text-fg-subtle">Probably gone before you pick</p>
                      {atRisk.length ? (
                        <ul className="mt-1 space-y-1">
                          {atRisk.map(({ p, c }) => (
                            <li key={p.id} className="flex justify-between gap-2">
                              <span>
                                <PlayerName id={p.id} name={p.name} /> <span className="text-xs text-fg-subtle">{p.position}</span>
                              </span>
                              <span className="text-fg-muted">{pct(c)} there</span>
                            </li>
                          ))}
                        </ul>
                      ) : (
                        <p className="mt-1 text-fg-muted">Nobody who&apos;d help you much.</p>
                      )}
                    </div>
                  </div>
                  <p className="mt-2 text-[11px] text-fg-subtle">
                    The {picksAway} pick{picksAway === 1 ? "" : "s"} ahead of you played out 200 times with each manager&apos;s drafting habits. &quot;+&quot; is
                    points per week he&apos;d add to your starting lineup.
                  </p>
                </>
              )}
            </section>
          )}

          <div className="grid gap-5 lg:grid-cols-[1fr_17rem]">
            <section className="rounded-xl border border-white/10 bg-white/5 p-4">
              <div className="mb-3 flex flex-wrap items-center gap-2">
                <span className="mr-1 text-xs uppercase tracking-wide text-fg-subtle">Best available</span>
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
                    <th className="text-right">Adds</th>
                    <th className="hidden text-right sm:table-cell">At your pick</th>
                    {rehMyTurn && <th />}
                  </tr>
                </thead>
                <tbody>
                  {shown.map((p) => {
                    const fit = impact(p);
                    return (
                      <tr key={p.id} className="border-t border-white/10">
                        <td className="py-1.5 text-fg-subtle">{p.rank}</td>
                        <td>
                          <PlayerName id={p.id} name={p.name} /> <span className="text-xs text-fg-subtle">{p.position} · {p.team ?? "FA"}</span>
                          <PlayerTags player={p} />
                          {targets[p.sleeper_player_id ?? p.id] && <span title={targets[p.sleeper_player_id ?? p.id].note || "Your breakout target"} className="ml-1 rounded bg-warn-500/15 px-1 text-[10px] text-warn-300">★ target</span>}
                          {needPositions.has(p.position ?? "") && fit > 0.5 && <span className="ml-1 rounded bg-accent-500/15 px-1 text-[10px] text-accent-300">need</span>}
                        </td>
                        <td className="text-right">{fmt(p.weekly)}</td>
                        <td className="text-right text-fg-muted">+{fmt(fit)}</td>
                        <td className="hidden text-right text-fg-muted sm:table-cell">{chance && nextMine ? pct(chance.get(p.id) ?? 0) : "-"}</td>
                        {rehMyTurn && (
                          <td className="pl-2 text-right">
                            <button onClick={() => draftPlayer(p.id)} className="rounded border border-accent-400/50 px-2 py-0.5 text-xs text-accent-200 hover:bg-accent-500/15">
                              Draft
                            </button>
                          </td>
                        )}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </section>

            <aside className="space-y-4">
              <div className="rounded-xl border border-white/10 bg-white/5 p-4 text-sm">
                <p className="text-xs uppercase tracking-wide text-fg-subtle">Your roster</p>
                <p className="mb-2 text-xs text-fg-subtle">{fmt(rosterScore(myRoster, setup.slots, setup.replacement))} pts/wk projected</p>
                {myRoster.length ? (
                  <ul className="space-y-1">
                    {myRoster.map((p) => {
                      const pending = state.pendingKeepers.some((k) => k.player.id === p.id);
                      const kept = [...state.made.values()].some((m) => m.keeper && m.player.id === p.id);
                      return (
                        <li key={p.id} className="flex justify-between gap-2">
                          <span>
                            <PlayerName id={p.id} name={p.name} /> <span className="text-xs text-fg-subtle">{p.position}</span>
                            {(pending || kept) && <span className="ml-1 text-xs text-keeper-300">K</span>}
                          </span>
                          <span className="text-fg-subtle">{fmt(p.weekly)}</span>
                        </li>
                      );
                    })}
                  </ul>
                ) : (
                  <p className="text-fg-subtle">No players yet.</p>
                )}
                <p className="mt-3 text-xs uppercase tracking-wide text-fg-subtle">Still need</p>
                <p className="text-fg-muted">{needs.length ? needs.map(slotLabel).join(", ") : "Every starting spot is filled."}</p>
              </div>

              <div className="rounded-xl border border-white/10 bg-white/5 p-4 text-sm">
                <p className="mb-2 text-xs uppercase tracking-wide text-fg-subtle">Latest picks</p>
                {state.recent.length ? (
                  <ul className="space-y-1">
                    {state.recent.map((m) => (
                      <li key={m.pick.overall} className="flex justify-between gap-2">
                        <span className="truncate">
                          <span className="text-fg-subtle">{pickLabel(m.pick)}</span> <PlayerName id={m.player.id} name={m.player.name} /> <span className="text-xs text-fg-subtle">{m.player.position}</span>
                        </span>
                        <span className="shrink-0 text-xs text-fg-subtle">{teamName(m.pick.teamId)}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-fg-subtle">No picks yet.</p>
                )}
              </div>

              {state.pendingKeepers.length > 0 && (
                <div className="rounded-xl border border-keeper-500/20 bg-keeper-500/5 p-4 text-sm">
                  <p className="mb-1 text-xs uppercase tracking-wide text-keeper-200/70">Keepers held off the board</p>
                  <p className="mb-2 text-xs text-fg-subtle">Not in Sleeper yet, so we expect them in their keeper round (from your Keepers page, or each team&apos;s best projected keeper).</p>
                  <ul className="space-y-1">
                    {state.pendingKeepers.map((k) => (
                      <li key={k.pick.overall} className="flex justify-between gap-2">
                        <span className="truncate">
                          <PlayerName id={k.player.id} name={k.player.name} /> <span className="text-xs text-fg-subtle">{k.player.position}</span>
                        </span>
                        <span className="shrink-0 text-xs text-fg-subtle">
                          {teamName(k.pick.teamId)} · rd {k.pick.round}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </aside>
          </div>

          <div className="overflow-x-auto rounded-lg border border-white/10">
            <table className="w-full text-left text-xs">
              <thead className="bg-white/5">
                <tr>
                  <th className="sticky left-0 bg-black/60 px-2 py-2">Rd</th>
                  {state.bySlot.map((t) => (
                    <th key={t} className={`whitespace-nowrap px-2 py-2 ${t === userTeam ? "text-accent-300" : ""}`}>
                      {teamName(t)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: state.board.length / Math.max(1, n) }, (_, r) => r + 1).map((round) => {
                  const row = state.board.filter((p) => p.round === round);
                  const ordered = state.bySlot.map((t) => row.find((p) => p.original === t)!);
                  return (
                    <tr key={round} className="border-t border-white/10">
                      <td className="sticky left-0 bg-black/60 px-2 py-1.5 font-medium">{round}</td>
                      {ordered.map((p) => {
                        if (!p) return <td key={`${round}-x`} />;
                        const m = state.made.get(p.overall);
                        const k = !m ? state.pendingKeepers.find((x) => x.pick.overall === p.overall) : undefined;
                        const owner = m?.pick.teamId ?? p.teamId;
                        const current = onClock?.overall === p.overall;
                        return (
                          <td key={p.overall} className={`whitespace-nowrap px-2 py-1.5 ${current ? "bg-accent-500/15" : ""} ${owner === userTeam ? "text-accent-200" : "text-fg-muted"}`}>
                            {m ? (
                              <>
                                <PlayerName id={m.player.id} name={m.player.name} />
                                {m.keeper && <span className="ml-1 text-keeper-300">K</span>}
                              </>
                            ) : k ? (
                              <span className="text-keeper-200/60">
                                <PlayerName id={k.player.id} name={k.player.name} /> <span className="text-keeper-300">K?</span>
                              </span>
                            ) : (
                              <span className="text-fg-subtle">{pickLabel(p)}</span>
                            )}
                            {owner !== p.original && <span className="block text-[10px] text-fg-subtle">to {teamName(owner)}</span>}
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
            K = keeper, K? = expected keeper not in Sleeper yet. Player values are the same as the mock draft and Keepers page (Sleeper projections in your
            scoring, or your uploaded rankings for the order).
            {!state.inLeague && " This draft isn't your league's, so opponents are treated as average drafters and there are no keepers."}
          </p>

          {!replay && userTeam && (myTurn || myNextIndex > 0) && (
            <div className="fixed inset-x-0 bottom-0 z-30 border-t border-white/10 bg-black/90 px-4 py-3 text-sm backdrop-blur sm:hidden" role="status" aria-live="polite">
              {myTurn ? (
                top ? (
                  <>
                    <p className="text-xs text-accent-300">You&apos;re on the clock · {pickLabel(onClock!)}</p>
                    <p className="flex items-center justify-between gap-2 text-base font-semibold">
                      <span>
                        Take <PlayerName id={top.player.id} name={top.player.name} /> <span className="text-xs font-normal text-fg-subtle">{top.player.position}</span>
                      </span>
                      {rehMyTurn && (
                        <button onClick={() => draftPlayer(top.player.id)} className="shrink-0 rounded-md bg-accent-500 px-3 py-1 text-sm font-medium text-black">
                          Draft{clockLeft != null ? ` · ${clockLeft}s` : ""}
                        </button>
                      )}
                    </p>
                    {rec && rec.key === key && rec.result.results.length > 1 && (
                      <p className="text-xs text-fg-muted">
                        Backups: {rec.result.results.slice(1, 3).map((r) => `${r.player.name} (${r.player.position})`).join(", ")}
                      </p>
                    )}
                  </>
                ) : (
                  <p className="text-accent-200">You&apos;re on the clock. Working out the best pick...</p>
                )
              ) : (
                <>
                  <p className="font-medium">
                    Your next pick {pickLabel(state.remaining[myNextIndex])} · {myNextIndex} pick{myNextIndex === 1 ? "" : "s"} away
                  </p>
                  {phoneLikely.length > 0 && <p className="text-xs text-fg-muted">Likely still there: {phoneLikely.join(", ")}</p>}
                </>
              )}
            </div>
          )}
        </>
      )}
    </div>
  );
}

function RehearsalScorecard(props: {
  report: ReturnType<typeof rehearsalReport>;
  mine: Record<number, MyRehearsalPick>;
  realPicks: readonly LivePick[];
  nameOf: (id: string) => string | null;
  label: (overall: number) => string;
  onAgain: () => void;
  hasReal: boolean;
}) {
  const { report: r, mine, realPicks, nameOf, label, onAgain, hasReal } = props;
  const ord = (k: number) => `${k}${k % 10 === 1 && k !== 11 ? "st" : k % 10 === 2 && k !== 12 ? "nd" : k % 10 === 3 && k !== 13 ? "rd" : "th"}`;
  const realName = (overall: number) => {
    const p = realPicks.find((x) => x.pick_no === overall && !x.is_keeper);
    if (!p) return null;
    return nameOf(p.player_id) ?? ([p.metadata?.first_name, p.metadata?.last_name].filter(Boolean).join(" ") || null);
  };
  const diff = r.realScore != null ? r.myScore - r.realScore : null;
  const rows = Object.entries(mine)
    .map(([o, m]) => ({ overall: Number(o), ...m }))
    .sort((a, b) => a.overall - b.overall);
  return (
    <section className="rounded-xl border border-accent-500/30 bg-accent-500/5 p-4 text-sm">
      <p className="text-xs uppercase tracking-wide text-accent-300/80">Rehearsal scorecard</p>
      <h2 className="mt-1 text-lg font-semibold">
        Your roster: {fmt(r.myScore)} pts/wk
        {r.myRank ? `, the ${r.myRank === 1 ? "title favorite" : `${ord(r.myRank)}-best title odds of ${r.teams}`} (${fmt(r.myTitlePct ?? 0)}%)` : ""}.
      </h2>
      <ul className="mt-2 space-y-1 text-fg-muted">
        {hasReal && diff != null && (
          <li>
            <b>Against the real draft.</b> The roster you really drafted projects to {fmt(r.realScore!)} pts/wk
            {r.realTitlePct != null ? ` (${fmt(r.realTitlePct)}% title odds)` : ""}, so this rehearsal came out{" "}
            {Math.abs(diff) < 0.5 ? "about even" : `${fmt(Math.abs(diff))} pts/wk ${diff > 0 ? "better" : "worse"}`}.
          </li>
        )}
        <li>
          <b>The coach.</b> You went with the coach&apos;s top pick {r.followedCoach} of {r.coachAsked} time{r.coachAsked === 1 ? "" : "s"}
          {r.picks > r.coachAsked ? ` (${r.picks - r.coachAsked} pick${r.picks - r.coachAsked === 1 ? "" : "s"} made before the coach had finished)` : ""}.
        </li>
        <li>
          <b>The clock.</b> {Math.round(r.avgSeconds)} seconds a pick on average, slowest {r.slowest}s
          {r.timedOut ? `; the clock ran out ${r.timedOut} time${r.timedOut === 1 ? "" : "s"} and the coach picked for you` : ""}.
        </li>
      </ul>
      <div className="mt-3 overflow-x-auto">
        <table className="w-full text-left text-xs">
          <thead className="text-fg-subtle">
            <tr>
              <th className="py-1 pr-2">Pick</th>
              <th className="px-2">You took</th>
              <th className="px-2">Coach said</th>
              {hasReal && <th className="px-2">Really taken there</th>}
              <th className="px-2 text-right">Time</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((m) => (
              <tr key={m.overall} className="border-t border-white/10">
                <td className="py-1.5 pr-2 text-fg-subtle">{label(m.overall)}</td>
                <td className="px-2">
                  <b>{nameOf(m.playerId) ?? m.playerId}</b>
                  {m.timedOut && <span className="ml-1 text-warn-200">(clock)</span>}
                </td>
                <td className={`px-2 ${m.coachTopId && m.coachTopId !== m.playerId ? "text-warn-100" : "text-fg-muted"}`}>
                  {m.coachTopName ?? "-"}
                </td>
                {hasReal && <td className="px-2 text-fg-muted">{realName(m.overall) ?? "-"}</td>}
                <td className="px-2 text-right text-fg-muted">{m.seconds}s</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <button onClick={onAgain} className="rounded-md bg-accent-500 px-3 py-1.5 text-xs font-medium text-black hover:bg-accent-400">
          Run it again
        </button>
        <span className="text-[11px] text-fg-subtle">
          Points use this year&apos;s player values and 2,000 simulated seasons, so treat it as practice, not a grade of the real draft.
        </span>
      </div>
    </section>
  );
}

function StatusBar(props: {
  draft: LiveDraft;
  replay: boolean;
  upTo: number | null;
  onClock: { teamId: string; round: number; overall: number } | null;
  myTurn: boolean;
  label: string;
  teamName: (id: string) => string;
  secondsAgo: number | null;
  made: number;
  total: number;
  rehearsal?: boolean;
  clockLeft?: number | null;
}) {
  const { draft, replay, upTo, onClock, myTurn, label, teamName, secondsAgo, made, total, rehearsal, clockLeft } = props;
  let text: string;
  if (replay && upTo == null) text = `Finished draft · ${made} of ${total} picks`;
  else if (draft.status === "pre_draft") text = `Waiting for the draft to start${draft.start_time ? ` (${new Date(draft.start_time).toLocaleString()})` : ""}`;
  else if (draft.status === "paused") text = `Paused · next up ${onClock ? `${label} ${teamName(onClock.teamId)}` : ""}`;
  else if (onClock) text = `Pick ${label} · ${myTurn ? "You're on the clock" : `${teamName(onClock.teamId)} on the clock`}`;
  else text = "Draft complete";
  if (rehearsal) text = `Dress rehearsal · ${text}`;
  const live = !replay && draft.status === "drafting";
  return (
    <div className={`flex flex-wrap items-center justify-between gap-2 rounded-lg border px-4 py-2 text-sm ${myTurn ? "border-accent-500/40 bg-accent-500/10" : "border-white/10 bg-white/5"}`}>
      <span className="flex items-center gap-2">
        {live && <span className="inline-block h-2 w-2 animate-pulse rounded-full bg-accent-400" />}
        <span className={myTurn ? "font-medium text-accent-200" : "text-fg-muted"}>{text}</span>
      </span>
      {rehearsal && clockLeft != null && (
        <span className={`rounded px-2 py-0.5 font-mono text-sm ${clockLeft <= 10 ? "bg-bad-500/20 text-bad-200" : "bg-white/10 text-fg-muted"}`} aria-live="polite">
          {Math.floor(clockLeft / 60)}:{String(clockLeft % 60).padStart(2, "0")}
        </span>
      )}
      {!rehearsal && !replay && secondsAgo !== null && <span className="text-xs text-fg-subtle">Checked Sleeper {secondsAgo < 5 ? "just now" : `${secondsAgo}s ago`}</span>}
    </div>
  );
}
