"use client";

// Tap a player's name anywhere in a league to open his card: a short write-up
// for this week, his fantasy points week by week in your league's scoring, and
// his team's depth chart at his position. Data: app/api/leagues/[id]/players/[playerId].
//
// <PlayerCardProvider leagueId> sits in the league layout; <PlayerName id name />
// is the tappable name. Outside a league (no provider) the name is plain text.
//
// Pass `compareWith` (Matchup: the other team's player in the same slot;
// Lineup: bench options for his slot) and the pop-up opens on a simple
// side-by-side of the two players instead, with his full card one tap away.

import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import type { PlayerCardData } from "@/lib/playerCard";
import { compareHref, MAX_COMPARE, parseIds } from "@/lib/compare";
import { Hint } from "./hint";
import { InjuryTag } from "./injury-tag";
import { SignalNoiseView } from "./signal-noise";
import { WeekOutlookView } from "./week-outlook-view";

export type CompareOption = { id: string; name: string; /** Short reason, e.g. "their QB" or "bench". */ label?: string };
type Current = { id: string; name: string; compareWith?: CompareOption[] };
type Ctx = { open: (id: string, name: string, compareWith?: CompareOption[]) => void };
const PlayerCardContext = createContext<Ctx | null>(null);

export function PlayerCardProvider({ leagueId, children }: { leagueId: string; children: React.ReactNode }) {
  const [current, setCurrent] = useState<Current | null>(null);
  const open = useCallback((id: string, name: string, compareWith?: CompareOption[]) => setCurrent({ id, name, compareWith }), []);
  const close = useCallback(() => setCurrent(null), []);
  return (
    <PlayerCardContext.Provider value={{ open }}>
      {children}
      {current && <PlayerCardModal key={`${current.id}|${(current.compareWith ?? []).map((o) => o.id).join(",")}`} leagueId={leagueId} id={current.id} name={current.name} compareWith={current.compareWith} onClose={close} />}
    </PlayerCardContext.Provider>
  );
}

/** A player's name you can tap to open his card. Ids that aren't Sleeper player ids (e.g. "rank:...") stay plain text. */
export function PlayerName({
  id,
  name,
  className = "",
  children,
  compareWith,
}: {
  id: string | null | undefined;
  name: string;
  className?: string;
  children?: React.ReactNode;
  compareWith?: CompareOption[];
}) {
  const ctx = useContext(PlayerCardContext);
  if (!ctx || !id || !/^[A-Za-z0-9]+$/.test(id)) return <span className={className}>{children ?? name}</span>;
  return (
    <button
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        ctx.open(id, name, compareWith?.filter((o) => o.id && /^[A-Za-z0-9]+$/.test(o.id) && o.id !== id));
      }}
      className={`text-left underline decoration-white/20 decoration-dotted underline-offset-4 hover:text-accent-200 hover:decoration-accent-400 ${className}`}
    >
      {children ?? name}
    </button>
  );
}

const cache = new Map<string, PlayerCardData>();
const fmt = (n: number) => (Math.round(n * 10) / 10).toFixed(1);

/** One player's card data (cached for the visit). */
function useCardData(leagueId: string, id: string | null) {
  const key = `${leagueId}|${id}`;
  const [data, setData] = useState<PlayerCardData | null>(id ? cache.get(key) ?? null : null);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!id) return;
    let live = true;
    setError(null);
    setData(cache.get(key) ?? null);
    if (!cache.has(key)) {
      fetch(`/api/leagues/${leagueId}/players/${encodeURIComponent(id)}`)
        .then(async (r) => {
          const body = await r.json();
          if (!r.ok) throw new Error(body.error ?? "Could not load this player.");
          return body as PlayerCardData;
        })
        .then((d) => {
          cache.set(key, d);
          if (live) setData(d);
        })
        .catch((e) => live && setError(e.message));
    }
    return () => {
      live = false;
    };
  }, [key, leagueId, id]);
  return { data, error };
}

function PlayerCardModal({ leagueId, id, name, compareWith, onClose }: { leagueId: string; id: string; name: string; compareWith?: CompareOption[]; onClose: () => void }) {
  const { data, error } = useCardData(leagueId, id);
  const options = compareWith ?? [];
  // null = his full card; a number = side by side with that option.
  const [vs, setVs] = useState<number | null>(options.length ? 0 : null);
  const other = vs === null ? null : options[vs] ?? null;
  const panel = useRef<HTMLDivElement>(null);
  const router = useRouter();

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    panel.current?.focus();
    return () => {
      document.removeEventListener("keydown", onKey);
      document.body.style.overflow = prev;
    };
  }, [onClose]);

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center" onClick={onClose}>
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={name}
        tabIndex={-1}
        onClick={(e) => e.stopPropagation()}
        className="max-h-[88vh] w-full overflow-y-auto rounded-t-2xl border border-white/10 bg-ink-900 p-5 shadow-2xl outline-none sm:max-w-lg sm:rounded-2xl"
      >
        {options.length > 0 && (
          <div className="mb-3 flex flex-wrap gap-1.5 pr-8 text-xs" role="tablist" aria-label="View">
            {options.map((o, i) => (
              <button
                key={o.id}
                type="button"
                role="tab"
                aria-selected={vs === i}
                onClick={() => setVs(i)}
                className={`rounded-md px-2.5 py-1 ${vs === i ? "bg-accent-500/20 text-accent-100" : "bg-white/5 text-fg-muted hover:text-fg"}`}
              >
                vs {o.name}
                {o.label && <span className="ml-1 text-fg-subtle">({o.label})</span>}
              </button>
            ))}
            <button
              type="button"
              role="tab"
              aria-selected={vs === null}
              onClick={() => setVs(null)}
              className={`rounded-md px-2.5 py-1 ${vs === null ? "bg-accent-500/20 text-accent-100" : "bg-white/5 text-fg-muted hover:text-fg"}`}
            >
              Full card
            </button>
          </div>
        )}
        {other ? (
          <div className="flex items-start justify-between gap-3">
            <h2 className="text-lg font-semibold leading-tight">
              {data?.name ?? name} <span className="text-fg-subtle">vs</span> {other.name}
            </h2>
            <button type="button" onClick={onClose} aria-label="Close" className="-mr-1 -mt-1 rounded-md px-2 py-1 text-xl leading-none text-fg-subtle hover:bg-white/10 hover:text-fg">
              ×
            </button>
          </div>
        ) : (
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold leading-tight">
              {data?.name ?? name}
              {data && <InjuryTag injury={data.injury} />}
            </h2>
            {data && (
              <p className="mt-0.5 text-xs text-fg-subtle">
                {[data.position, data.team ?? "Free agent", data.number && `#${data.number}`, data.age && `Age ${data.age}`, data.yearsExp !== null && (data.yearsExp === 0 ? "Rookie" : `Year ${data.yearsExp + 1}`), data.college]
                  .filter(Boolean)
                  .join(" · ")}
              </p>
            )}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-1 -mt-1 rounded-md px-2 py-1 text-xl leading-none text-fg-subtle hover:bg-white/10 hover:text-fg">
            ×
          </button>
        </div>
        )}

        {error && <p className="mt-4 rounded-md bg-bad-500/15 px-3 py-2 text-sm text-bad-200">{error}</p>}
        {other ? (
          <SideBySide leagueId={leagueId} a={data} b={other} />
        ) : (
          <>
            {!data && !error && <CardSkeleton />}
            {data && <CardBody data={data} />}
          </>
        )}
        <button
          type="button"
          onClick={() => {
            // On the compare page, add him to the players already there; anywhere else, start a comparison with him.
            const here = new URL(window.location.href);
            const onCompare = here.pathname.endsWith("/season/compare");
            const current = onCompare ? parseIds(here.searchParams.get("ids") ?? "") : [];
            const add = other ? [id, other.id] : [id];
            const ids = [...current, ...add.filter((x) => !current.includes(x))].slice(-MAX_COMPARE);
            onClose();
            router.push(compareHref(leagueId, ids, here.searchParams.get("team")), { scroll: !onCompare });
          }}
          className="mt-4 block w-full rounded-lg bg-white/10 px-3 py-2 text-center text-sm font-medium text-fg hover:bg-white/15"
        >
          {other ? "Open both in the full Compare page" : `Compare ${data?.name ?? name} with other players`}
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- side by side

const avg = (xs: number[]) => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
type Stat = { label: string; a: number | null; b: number | null; show: (n: number) => string; better: "high" | "low" | null; hint?: string };

/** The few numbers that decide a start/sit or a matchup, for two players next to each other. */
export function sideBySideStats(a: PlayerCardData, b: PlayerCardData): Stat[] {
  const pts = (d: PlayerCardData) => d.games.filter((g) => g.played).map((g) => g.points ?? 0);
  const last3 = (d: PlayerCardData) => avg(pts(d).slice(-3));
  const pct = (n: number) => `${Math.round(n * 100)}%`;
  const o = (d: PlayerCardData) => d.thisWeek?.outlook ?? null;
  return [
    { label: "Projected", a: a.thisWeek?.projection ?? null, b: b.thisWeek?.projection ?? null, show: fmt, better: "high" },
    { label: "Floor", a: o(a)?.floor ?? null, b: o(b)?.floor ?? null, show: fmt, better: "high", hint: "A bad week for him: 9 in 10 weeks beat this." },
    { label: "Ceiling", a: o(a)?.ceiling ?? null, b: o(b)?.ceiling ?? null, show: fmt, better: "high", hint: "A great week for him: 1 in 10 weeks beat this." },
    { label: "Boom odds", a: o(a)?.boomPct ?? null, b: o(b)?.boomPct ?? null, show: pct, better: "high", hint: "Chance of a top-12 week at his position (top-6 QB/TE)." },
    { label: "Dud odds", a: o(a)?.dudPct ?? null, b: o(b)?.dudPct ?? null, show: pct, better: "low", hint: "Chance he scores under half his projection." },
    { label: "Season avg", a: a.seasonAvg, b: b.seasonAvg, show: fmt, better: "high" },
    { label: "Last 3 games", a: last3(a), b: last3(b), show: fmt, better: "high" },
    { label: "Best game", a: pts(a).length ? Math.max(...pts(a)) : null, b: pts(b).length ? Math.max(...pts(b)) : null, show: fmt, better: "high" },
    { label: "Games played", a: pts(a).length, b: pts(b).length, show: (n) => String(n), better: null },
  ];
}

function SideBySide({ leagueId, a, b }: { leagueId: string; a: PlayerCardData | null; b: CompareOption }) {
  const { data: bd, error } = useCardData(leagueId, b.id);
  if (error) return <p className="mt-4 rounded-md bg-bad-500/15 px-3 py-2 text-sm text-bad-200">{error}</p>;
  if (!a || !bd) return <CardSkeleton />;
  const stats = sideBySideStats(a, bd);
  const head = (d: PlayerCardData, right = false) => (
    <div className={`min-w-0 ${right ? "text-right" : ""}`}>
      <p className="truncate font-medium">
        {d.name}
        <InjuryTag injury={d.injury} />
      </p>
      <p className="truncate text-xs text-fg-subtle">
        {d.position} · {d.team ?? "FA"}
        {d.thisWeek?.opponent ? ` vs ${d.thisWeek.opponent}` : d.thisWeek ? "" : " · no game"}
      </p>
    </div>
  );
  const weeks = [...new Set([...a.games, ...bd.games].map((g) => g.week))].sort((x, y) => x - y).slice(-6);
  const ptsIn = (d: PlayerCardData, w: number) => {
    const g = d.games.find((x) => x.week === w);
    return g?.played ? g.points ?? 0 : null;
  };
  return (
    <>
      <div className="mt-4 grid grid-cols-[1fr_auto_1fr] items-end gap-3 border-b border-white/10 pb-2">
        {head(a)}
        <span className="pb-1 text-xs text-fg-subtle">Week {a.week}</span>
        {head(bd, true)}
      </div>
      <table className="mt-1 w-full text-sm">
        <tbody>
          {stats.map((s) => {
            const lead = s.better && s.a !== null && s.b !== null && s.a !== s.b ? ((s.better === "high") === s.a > s.b ? "a" : "b") : null;
            const cell = (v: number | null, me: "a" | "b") => (
              <td className={`py-1.5 tabular-nums ${me === "b" ? "text-right" : ""} ${lead === me ? "font-semibold text-accent-200" : "text-fg-muted"}`}>
                {v === null ? "–" : s.show(v)}
              </td>
            );
            return (
              <tr key={s.label} className="border-b border-white/[0.06]">
                {cell(s.a, "a")}
                <td className="py-1.5 text-center text-xs text-fg-subtle">{s.hint ? <Hint text={s.hint}>{s.label}</Hint> : s.label}</td>
                {cell(s.b, "b")}
              </tr>
            );
          })}
        </tbody>
      </table>
      {weeks.length > 0 && (
        <section className="mt-4">
          <h3 className="mb-1 text-xs font-medium uppercase tracking-wide text-fg-subtle">Last {weeks.length} weeks</h3>
          <table className="w-full text-xs tabular-nums">
            <tbody>
              {weeks.map((w) => {
                const x = ptsIn(a, w);
                const y = ptsIn(bd, w);
                return (
                  <tr key={w} className="border-b border-white/[0.06]">
                    <td className={`py-1 ${x !== null && y !== null && x > y ? "text-accent-200" : "text-fg-muted"}`}>{x === null ? "–" : fmt(x)}</td>
                    <td className="py-1 text-center text-fg-subtle">Wk {w}</td>
                    <td className={`py-1 text-right ${x !== null && y !== null && y > x ? "text-accent-200" : "text-fg-muted"}`}>{y === null ? "–" : fmt(y)}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </section>
      )}
      <p className="mt-4 text-[11px] leading-snug text-fg-subtle">
        The better number in each row is highlighted. Same projections and ranges as Lineup, in your league&apos;s scoring. Floor vs ceiling is a tie-breaker: go with the higher projection unless they&apos;re close.
      </p>
    </>
  );
}

function CardSkeleton() {
  return (
    <div className="mt-4 animate-pulse space-y-3" aria-label="Loading">
      <div className="h-12 rounded-lg bg-white/5" />
      <div className="h-16 rounded-lg bg-white/5" />
      <div className="h-24 rounded-lg bg-white/5" />
    </div>
  );
}

function CardBody({ data }: { data: PlayerCardData }) {
  const tw = data.thisWeek;
  return (
    <>
      <section className="mt-4 rounded-xl bg-white/5 p-3">
        <div className="flex items-baseline justify-between gap-2">
          <span className="text-sm text-fg-muted">
            Week {data.week}
            {tw?.opponent ? ` vs ${tw.opponent}` : ""}
          </span>
          {tw ? (
            <span className="text-sm">
              <b className="text-base">{fmt(tw.projection)}</b> <span className="text-fg-subtle">projected</span>
            </span>
          ) : (
            <span className="text-sm text-fg-subtle">No game</span>
          )}
        </div>
        {tw?.outlook && <WeekOutlookView o={tw.outlook} position={data.position} className="mt-2" />}
        {tw?.split && (
          <p className="mt-2 text-xs text-fg-subtle">
            <Hint text={tw.split.note} className="rounded bg-white/10 px-1.5 py-0.5 text-fg-muted">
              Our model {tw.split.gap > 0 ? "+" : ""}
              {fmt(tw.split.gap)} vs Sleeper
            </Hint>
          </p>
        )}
      </section>

      <section className="mt-4">
        <p className="text-sm leading-relaxed text-fg">{data.writeup.text}</p>
        <p className="mt-1 text-[11px] text-fg-subtle">
          {data.writeup.by === "claude" ? `Written by Claude for week ${data.writeup.week} from our numbers.` : "Summary from our numbers, updated as they change."}
        </p>
      </section>

      <WeekByWeek data={data} />

      {data.signal && <SignalNoiseView s={data.signal} name={data.name} />}

      {data.depth.length > 0 && (
        <section className="mt-5">
          <h3 className="mb-1.5 text-xs font-medium uppercase tracking-wide text-fg-subtle">
            {data.team} depth chart · {data.position}
          </h3>
          <ol className="space-y-1 text-sm">
            {data.depth.map((d, i) => (
              <li key={d.id} className={`flex items-center gap-2 rounded-md px-2 py-1 ${d.isThis ? "bg-accent-500/15 text-accent-100" : "text-fg-muted"}`}>
                <span className="w-5 text-xs text-fg-subtle">{d.order === null ? "–" : i + 1}</span>
                {d.isThis ? <span>{d.name}</span> : <PlayerName id={d.id} name={d.name} />}
                <InjuryTag status={d.injuryStatus} />
              </li>
            ))}
          </ol>
        </section>
      )}

      <p className="mt-5 text-[11px] leading-snug text-fg-subtle">
        Points in your league&apos;s scoring. Stats and depth chart from Sleeper; projection and range as on Start / sit.
      </p>
    </>
  );
}

function WeekByWeek({ data }: { data: PlayerCardData }) {
  const games = data.games;
  const lastPlayed = [...games].reverse().find((g) => g.played)?.week ?? null;
  const [picked, setPicked] = useState<number | null>(lastPlayed);
  if (!games.length) return null;
  const max = Math.max(10, ...games.map((g) => g.points ?? 0));
  const sel = games.find((g) => g.week === picked) ?? null;
  return (
    <section className="mt-5">
      <div className="mb-1.5 flex items-baseline justify-between">
        <h3 className="text-xs font-medium uppercase tracking-wide text-fg-subtle">Week by week</h3>
        {data.seasonAvg !== null && <span className="text-xs text-fg-muted">{fmt(data.seasonAvg)} a game</span>}
      </div>
      <div className="flex h-28 items-end gap-1" role="list">
        {games.map((g) => {
          const h = g.played ? Math.max(3, ((g.points ?? 0) / max) * 100) : 0;
          const avg = data.seasonAvg ?? 0;
          return (
            <button
              key={g.week}
              type="button"
              role="listitem"
              onClick={() => setPicked(g.week)}
              aria-label={g.played ? `Week ${g.week}: ${fmt(g.points ?? 0)} points` : `Week ${g.week}: no game`}
              className={`group flex h-full min-w-0 flex-1 flex-col items-center justify-end rounded-sm ${picked === g.week ? "bg-white/10" : "hover:bg-white/5"}`}
            >
              <span className="mb-0.5 text-[10px] tabular-nums text-fg-muted">{g.played ? Math.round(g.points ?? 0) : ""}</span>
              {g.played ? (
                <span
                  className={`w-full max-w-[18px] rounded-t-sm ${(g.points ?? 0) >= avg ? "bg-accent-400/80" : "bg-accent-400/35"}`}
                  style={{ height: `${h}%` }}
                />
              ) : (
                <span className="mb-0.5 text-[10px] text-fg-subtle">–</span>
              )}
            </button>
          );
        })}
      </div>
      <div className="mt-0.5 flex gap-1 border-t border-white/10 pt-0.5">
        {games.map((g) => (
          <span key={g.week} className="min-w-0 flex-1 text-center text-[10px] text-fg-subtle">
            {g.week}
          </span>
        ))}
      </div>
      {sel && (
        <p className="mt-2 text-xs text-fg-muted">
          <b className="text-fg">Week {sel.week}</b>
          {sel.opp ? ` vs ${sel.opp}` : ""}:{" "}
          {sel.played ? (
            <>
              {fmt(sel.points ?? 0)} pts
              {sel.snapPct !== null && ` · ${Math.round(sel.snapPct * 100)}% of snaps`}
              {sel.line && ` · ${sel.line}`}
              {sel.posRank !== null && ` · ${data.position}${sel.posRank} that week`}
            </>
          ) : (
            "no game (bye or didn't play)"
          )}
        </p>
      )}
    </section>
  );
}
