"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { PlayerName } from "@/components/player-card";
import { InjuryTag } from "@/components/injury-tag";
import { Hint } from "@/components/hint";
import {
  compareHref,
  formatMetric,
  GROUP_LABEL,
  GROUPS,
  leadCounts,
  leaders,
  matchupLabel,
  MAX_COMPARE,
  metricsFor,
  metricValue,
  WINDOW_LABEL,
  WINDOWS,
  type ComparePlayer,
  type CompareWindow,
  type MetricGroup,
} from "@/lib/compare";
import type { CompareCandidate } from "@/lib/compareServer";

type Props = {
  leagueId: string;
  team: number | null;
  week: number;
  lastWeek: number;
  players: ComparePlayer[];
  candidates: CompareCandidate[];
  teams: { rosterId: number; name: string }[];
};

const POSITIONS = ["QB", "RB", "WR", "TE", "K", "DEF"];
const RECENT_WEEKS = 6;

export default function CompareView({ leagueId, team, week, lastWeek, players, candidates, teams }: Props) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [groups, setGroups] = useState<MetricGroup[]>([...GROUPS]);
  const [win, setWin] = useState<CompareWindow>("season");
  const [perGame, setPerGame] = useState(true);
  const [picking, setPicking] = useState(players.length < 2);

  const ids = players.map((p) => p.id);
  const go = (next: string[]) => startTransition(() => router.push(compareHref(leagueId, next, team), { scroll: false }));
  const add = (id: string) => {
    if (ids.includes(id) || ids.length >= MAX_COMPARE) return;
    go([...ids, id]);
    if (ids.length + 1 >= 2) setPicking(false);
  };
  const remove = (id: string) => go(ids.filter((x) => x !== id));

  const metrics = useMemo(() => metricsFor(players, groups), [players, groups]);
  const summary = players.length >= 2 ? leadCounts(players, metrics, win, perGame) : null;
  const toggleGroup = (g: MetricGroup) => setGroups((cur) => (cur.includes(g) ? cur.filter((x) => x !== g) : GROUPS.filter((x) => cur.includes(x) || x === g)));

  return (
    <div className="mt-5">
      {/* Who's in the comparison */}
      <div className="flex flex-wrap items-center gap-2">
        {players.map((p) => (
          <span key={p.id} className="inline-flex items-center gap-1 rounded-full bg-white/10 py-1 pl-3 pr-1 text-sm">
            {p.name}
            <span className="text-xs text-fg-subtle">{p.position}</span>
            <button type="button" onClick={() => remove(p.id)} aria-label={`Remove ${p.name}`} className="rounded-full px-1.5 text-fg-subtle hover:bg-white/10 hover:text-fg">
              ×
            </button>
          </span>
        ))}
        {ids.length < MAX_COMPARE && (
          <button
            type="button"
            onClick={() => setPicking((x) => !x)}
            className={`rounded-full px-3 py-1 text-sm ${picking ? "bg-accent-500/20 text-accent-200" : "bg-accent-500 font-medium text-ink-950 hover:bg-accent-400"}`}
          >
            {picking ? "Done adding" : "+ Add player"}
          </button>
        )}
        {pending && <span className="text-xs text-fg-subtle">Loading…</span>}
      </div>

      {picking && <Picker candidates={candidates} chosen={ids} teams={teams} onAdd={add} full={ids.length >= MAX_COMPARE} />}

      {players.length === 0 && !picking && <p className="mt-6 text-sm text-fg-muted">Add two or more players to compare them.</p>}
      {players.length === 1 && <p className="mt-4 text-sm text-fg-muted">Add at least one more player to compare against {players[0].name}.</p>}

      {players.length > 0 && (
        <>
          {/* What to show */}
          <div className="mt-6 flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-5">
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Stats to show">
              {GROUPS.map((g) => (
                <button
                  key={g}
                  type="button"
                  aria-pressed={groups.includes(g)}
                  onClick={() => toggleGroup(g)}
                  className={`rounded-md px-2.5 py-1 text-xs ${groups.includes(g) ? "bg-accent-500/20 text-accent-200" : "bg-white/5 text-fg-muted hover:text-fg"}`}
                >
                  {groups.includes(g) ? "✓ " : ""}
                  {GROUP_LABEL[g]}
                </button>
              ))}
            </div>
            <Segmented
              label="Games"
              options={WINDOWS.map((w) => ({ value: w, label: WINDOW_LABEL[w] }))}
              value={win}
              onChange={(v) => setWin(v as CompareWindow)}
            />
            <Segmented
              label="Numbers"
              options={[
                { value: "pg", label: "Per game" },
                { value: "tot", label: "Totals" },
              ]}
              value={perGame ? "pg" : "tot"}
              onChange={(v) => setPerGame(v === "pg")}
            />
          </div>

          {summary && summary.rows > 0 && (
            <p className="mt-4 text-sm text-fg-muted">
              Of the {summary.rows} stats shown,{" "}
              {players
                .map((p, i) => ({ p, n: summary.counts[i] }))
                .sort((a, b) => b.n - a.n)
                .map(({ p, n }) => `${p.name} leads ${n}`)
                .join(", ")}
              . Leading more rows isn&apos;t the whole story: weigh the ones that matter for your lineup.
            </p>
          )}

          <div className={`mt-4 overflow-x-auto rounded-xl border border-white/10 ${pending ? "opacity-60" : ""}`}>
            <table className="w-full min-w-max border-collapse text-sm">
              <thead>
                <tr className="border-b border-white/10 bg-white/5 align-top">
                  <th className="sticky left-0 z-10 w-28 bg-ink-900 px-3 py-2 text-left text-xs font-medium text-fg-subtle sm:w-44">
                    {WINDOW_LABEL[win]}
                    {groups.some((g) => g !== "outlook") ? `, ${perGame ? "per game" : "totals"}` : ""}
                  </th>
                  {players.map((p) => (
                    <th key={p.id} className="min-w-[7.5rem] px-3 py-2 text-left !text-sm !font-normal !normal-case !tracking-normal !text-fg">
                      <div className="font-semibold">
                        <PlayerName id={p.id} name={p.name} />
                        <InjuryTag injury={p.injury} />
                      </div>
                      <div className="text-xs text-fg-subtle">
                        {p.position} · {p.team ?? "No team"}
                        {p.age ? ` · ${p.age}` : ""}
                      </div>
                      <div className={`mt-1 inline-block rounded px-1.5 py-0.5 text-[11px] ${p.owner.mine ? "bg-accent-500/20 text-accent-200" : p.owner.rosterId === null ? "bg-info-500/15 text-info-200" : "bg-white/10 text-fg-muted"}`}>
                        {p.owner.mine ? `Your team` : p.owner.label}
                      </div>
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {GROUPS.filter((g) => groups.includes(g)).map((g) => {
                  const rows = metrics.filter((m) => m.group === g);
                  return (
                    <GroupRows key={g} title={g === "outlook" ? `${GROUP_LABEL[g]} (week ${week}${lastWeek > week ? ` to ${lastWeek}` : ""})` : GROUP_LABEL[g]} span={players.length + 1}>
                      {rows.map((m) => {
                        const values = players.map((p) => metricValue(m, p, m.group === "outlook" ? "season" : win, perGame));
                        const top = leaders(values, m.lowerIsBetter);
                        return (
                          <tr key={m.key} className="border-t border-white/5">
                            <th scope="row" className="sticky left-0 z-10 bg-ink-900 px-3 py-1.5 text-left text-xs font-normal text-fg-muted">
                              {m.hint ? <Hint text={m.hint} className="text-left">{m.label}</Hint> : m.label}
                            </th>
                            {values.map((v, i) => (
                              <td key={players[i].id} className={`px-3 py-1.5 tabular-nums ${top.includes(i) ? "bg-good-500/10 font-semibold text-good-200" : "text-fg"}`}>
                                {formatMetric(m, v, perGame)}
                                {top.includes(i) && <span className="ml-1 text-[10px]" aria-label="best">▲</span>}
                              </td>
                            ))}
                          </tr>
                        );
                      })}
                      {g === "points" && <RecentRow players={players} />}
                      {g === "outlook" && <ScheduleRow players={players} />}
                    </GroupRows>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="mt-3 text-xs leading-snug text-fg-subtle">
            ▲ marks the best number in each row. Points are in your league&apos;s scoring. Stats, snaps and team shares from Sleeper&apos;s weekly box
            scores (shares count only the games he played). Projections, floor and ceiling are the same as Lineup and Waivers. Schedule ease compares
            how many points each defense has allowed to the position this season with the average defense. Tap a name for his full card.
          </p>
        </>
      )}
    </div>
  );
}

function GroupRows({ title, span, children }: { title: string; span: number; children: React.ReactNode }) {
  return (
    <>
      <tr className="border-t border-white/10 bg-white/[0.03]">
        <th colSpan={span} className="px-3 pb-1 pt-3 text-left text-[11px] font-medium uppercase tracking-wide text-fg-subtle">
          <span className="sticky left-3">{title}</span>
        </th>
      </tr>
      {children}
    </>
  );
}

/** Points in each of the last few weeks, same scale for everyone. */
function RecentRow({ players }: { players: ComparePlayer[] }) {
  const recent = players.map((p) => p.games.slice(-RECENT_WEEKS));
  const max = Math.max(10, ...recent.flat().map((g) => g.points ?? 0));
  return (
    <tr className="border-t border-white/5">
      <th scope="row" className="sticky left-0 z-10 bg-ink-900 px-3 py-1.5 text-left text-xs font-normal text-fg-muted">
        Last {RECENT_WEEKS} weeks
      </th>
      {recent.map((games, i) => (
        <td key={players[i].id} className="px-3 py-1.5">
          <div className="flex h-14 items-end gap-0.5" aria-label={games.map((g) => `Week ${g.week}: ${g.played ? g.points : "no game"}`).join(", ")}>
            {games.map((g) => (
              <div key={g.week} className="flex h-full w-5 flex-col items-center justify-end">
                <span className="text-[9px] tabular-nums text-fg-muted">{g.played ? Math.round(g.points ?? 0) : "–"}</span>
                {g.played && <span className="w-3 rounded-t-sm bg-accent-400/70" style={{ height: `${Math.max(3, ((g.points ?? 0) / max) * 70)}%` }} />}
              </div>
            ))}
          </div>
          <div className="flex gap-0.5">
            {games.map((g) => (
              <span key={g.week} className="w-5 text-center text-[9px] text-fg-subtle">
                {g.week}
              </span>
            ))}
          </div>
        </td>
      ))}
    </tr>
  );
}

const EASE = { easy: "text-good-300", tough: "text-bad-300", average: "text-fg-muted" } as const;

/** Each remaining game: week, opponent, projection, and how the defense treats his position. */
function ScheduleRow({ players }: { players: ComparePlayer[] }) {
  return (
    <tr className="border-t border-white/5 align-top">
      <th scope="row" className="sticky left-0 z-10 bg-ink-900 px-3 py-1.5 text-left text-xs font-normal text-fg-muted">
        <Hint className="text-left" text="Each game left: week, opponent, projected points, and whether the defense has been easy or tough on his position this season (10%+ either way).">Schedule</Hint>
      </th>
      {players.map((p) => (
        <td key={p.id} className="px-3 py-1.5">
          <ul className="space-y-0.5 text-xs tabular-nums">
            {p.ros.map((w) => {
              const label = matchupLabel(w.matchup);
              return (
                <li key={w.week} className="flex gap-1.5">
                  <span className="w-6 text-fg-subtle">{w.week}</span>
                  {w.opponent ? (
                    <>
                      <span className="w-9">{w.opponent}</span>
                      <span className="w-8 text-right">{w.projection.toFixed(1)}</span>
                      {label && label !== "average" && <span className={EASE[label]}>{label}</span>}
                    </>
                  ) : (
                    <span className="text-fg-subtle">Bye</span>
                  )}
                </li>
              );
            })}
          </ul>
        </td>
      ))}
    </tr>
  );
}

function Segmented({ label, options, value, onChange }: { label: string; options: { value: string; label: string }[]; value: string; onChange: (v: string) => void }) {
  return (
    <div className="inline-flex rounded-md bg-white/5 p-0.5 text-xs" role="radiogroup" aria-label={label}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={value === o.value}
          onClick={() => onChange(o.value)}
          className={`rounded px-2.5 py-1 ${value === o.value ? "bg-accent-500/25 text-accent-100" : "text-fg-muted hover:text-fg"}`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}

type Source = "all" | "mine" | "fa" | number;

function Picker({ candidates, chosen, teams, onAdd, full }: { candidates: CompareCandidate[]; chosen: string[]; teams: { rosterId: number; name: string }[]; onAdd: (id: string) => void; full: boolean }) {
  const [q, setQ] = useState("");
  const [source, setSource] = useState<Source>("all");
  const [pos, setPos] = useState<string | null>(null);
  const shown = useMemo(() => {
    const words = q.toLowerCase().replace(/[^a-z0-9 ]/g, "").split(" ").filter(Boolean);
    return candidates
      .filter((c) => !chosen.includes(c.id))
      .filter((c) => (source === "all" ? true : source === "mine" ? c.mine : source === "fa" ? c.rosterId === null : c.rosterId === source))
      .filter((c) => !pos || c.position === pos)
      .filter((c) => {
        if (!words.length) return true;
        const hay = `${c.name} ${c.team ?? ""}`.toLowerCase().replace(/[^a-z0-9 ]/g, "");
        return words.every((w) => hay.includes(w));
      })
      .slice(0, 40);
  }, [candidates, chosen, q, source, pos]);
  const chip = (active: boolean) => `rounded-md px-2 py-1 ${active ? "bg-accent-500/20 text-accent-200" : "bg-white/5 text-fg-muted hover:text-fg"}`;

  return (
    <div className="mt-4 rounded-xl border border-white/10 bg-white/5 p-3">
      <input
        type="search"
        value={q}
        onChange={(e) => setQ(e.target.value)}
        placeholder="Search a player or NFL team"
        className="w-full rounded-md border border-white/10 bg-ink-900 px-3 py-2 text-sm text-fg placeholder:text-fg-subtle focus:border-accent-400 focus:outline-none"
        autoFocus
      />
      <div className="mt-2 flex flex-wrap items-center gap-1.5 text-xs">
        <button type="button" className={chip(source === "all")} onClick={() => setSource("all")}>
          Everyone
        </button>
        <button type="button" className={chip(source === "mine")} onClick={() => setSource("mine")}>
          My team
        </button>
        <button type="button" className={chip(source === "fa")} onClick={() => setSource("fa")}>
          Free agents
        </button>
        <select
          aria-label="Another team"
          value={typeof source === "number" ? source : ""}
          onChange={(e) => setSource(e.target.value ? Number(e.target.value) : "all")}
          className={`${chip(typeof source === "number")} border-0 pr-6`}
        >
          <option value="">Another team…</option>
          {teams.map((t) => (
            <option key={t.rosterId} value={t.rosterId}>
              {t.name}
            </option>
          ))}
        </select>
        <span className="mx-1 hidden h-4 w-px bg-white/10 sm:inline-block" />
        {POSITIONS.map((p) => (
          <button key={p} type="button" className={chip(pos === p)} onClick={() => setPos(pos === p ? null : p)}>
            {p}
          </button>
        ))}
      </div>
      {full && <p className="mt-2 text-xs text-warn-300">That&apos;s {MAX_COMPARE} players, the most at once. Remove one to add another.</p>}
      <ul className="mt-2 max-h-72 divide-y divide-white/5 overflow-y-auto">
        {shown.length === 0 && <li className="py-3 text-sm text-fg-muted">No players match.</li>}
        {shown.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              disabled={full}
              onClick={() => onAdd(c.id)}
              className="flex w-full items-center gap-2 px-1 py-2 text-left text-sm hover:bg-white/5 disabled:opacity-50"
            >
              <span className="w-9 shrink-0 text-xs text-fg-subtle">{c.position}</span>
              <span className="min-w-0 flex-1 truncate">
                {c.name} <span className="text-xs text-fg-subtle">{c.team ?? ""}</span>
              </span>
              <span className={`hidden shrink-0 text-xs sm:inline ${c.mine ? "text-accent-200" : c.rosterId === null ? "text-info-200" : "text-fg-subtle"}`}>
                {c.mine ? "Your team" : c.owner}
              </span>
              <span className="w-10 shrink-0 text-right text-xs tabular-nums text-fg-muted">{c.proj ? c.proj.toFixed(1) : ""}</span>
              <span className="shrink-0 text-accent-300">+ Add</span>
            </button>
          </li>
        ))}
      </ul>
      <p className="mt-1 text-[11px] text-fg-subtle">Number on the right: projected points this week.</p>
    </div>
  );
}
