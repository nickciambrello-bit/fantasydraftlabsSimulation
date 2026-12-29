"use client";

import { useEffect, useMemo, useState } from "react";
import type { BreakoutRow } from "@fantasy-labs/engine";
import { readTargets, writeTargets, type BreakoutTargets } from "@/lib/breakoutTargets";

const TIER_LABEL: Record<BreakoutRow["tier"], string> = {
  "young-starter-1st": "Young starter, 1st-rounder",
  "young-starter": "Young starter",
  starter: "Starter, no red flags",
  other: "Doesn't fit",
};

export default function BreakoutList({ leagueId, season, rows }: { leagueId: string; season: number; rows: BreakoutRow[] }) {
  const [targets, setTargets] = useState<BreakoutTargets>({});
  const [show, setShow] = useState<"profile" | "targets" | "all">("profile");
  const [pos, setPos] = useState("ALL");
  useEffect(() => setTargets(readTargets(leagueId, season)), [leagueId, season]);
  const save = (next: BreakoutTargets) => {
    setTargets(next);
    writeTargets(leagueId, season, next);
  };
  const shown = useMemo(
    () =>
      rows.filter(
        (r) =>
          (pos === "ALL" || r.position === pos) &&
          (show === "all" || (show === "targets" ? Boolean(targets[r.id]) : r.tier === "young-starter-1st" || r.tier === "young-starter"))
      ),
    [rows, pos, show, targets]
  );
  const count = Object.keys(targets).length;

  return (
    <section className="mt-8">
      <div className="flex flex-wrap items-center gap-2 text-sm">
        {(
          [
            ["profile", "Young starters"],
            ["targets", `My targets (${count})`],
            ["all", "Everyone in range"],
          ] as const
        ).map(([k, label]) => (
          <button key={k} onClick={() => setShow(k)} className={`rounded-full px-3 py-1 ${show === k ? "bg-accent-500/20 text-accent-200" : "bg-white/5 text-fg-subtle"}`}>
            {label}
          </button>
        ))}
        <select value={pos} onChange={(e) => setPos(e.target.value)} className="ml-auto rounded-md border border-white/10 bg-white/5 px-2 py-1">
          {["ALL", "RB", "WR", "TE"].map((p) => (
            <option key={p}>{p}</option>
          ))}
        </select>
      </div>
      <p className="mt-2 text-xs text-fg-subtle">Aim for 4-6 targets: about 1 in 5 young starters hits, so a handful gives you a decent shot at one.</p>
      <div className="mt-3 overflow-x-auto rounded-lg border border-white/10">
        <table className="w-full text-left text-sm">
          <thead className="bg-white/5 text-fg-subtle">
            <tr>
              <th className="px-3 py-2">Target</th>
              <th className="px-3 py-2">Player</th>
              <th className="px-3 py-2">ADP</th>
              <th className="px-3 py-2">Profile</th>
              <th className="px-3 py-2">Past hit rate</th>
              <th className="px-3 py-2">Why / watch out</th>
              <th className="px-3 py-2">Your note</th>
            </tr>
          </thead>
          <tbody>
            {shown.map((r) => {
              const t = targets[r.id];
              return (
                <tr key={r.id} className="border-t border-white/10 align-top">
                  <td className="px-3 py-2">
                    <button
                      aria-label={t ? "Remove target" : "Mark as target"}
                      onClick={() => {
                        const next = { ...targets };
                        if (t) delete next[r.id];
                        else next[r.id] = { name: r.name, position: r.position, note: "" };
                        save(next);
                      }}
                      className={`text-lg ${t ? "text-warn-300" : "text-fg-subtle"}`}
                    >
                      {t ? "★" : "☆"}
                    </button>
                  </td>
                  <td className="px-3 py-2 font-medium">
                    {r.name} <span className="text-xs text-fg-subtle">{r.position} · {r.team ?? "FA"}</span>
                  </td>
                  <td className="px-3 py-2 text-fg-muted">
                    {r.position}
                    {r.positionAdp} <span className="text-xs text-fg-subtle">#{Math.round(r.adp)}</span>
                  </td>
                  <td className="px-3 py-2 text-fg-muted">{TIER_LABEL[r.tier]}</td>
                  <td className="px-3 py-2 text-fg-muted">{r.hitRate === null ? "-" : `${Math.round(r.hitRate * 100)}%`}</td>
                  <td className="px-3 py-2 text-xs">
                    <span className="text-good-300">{r.good.join(", ")}</span>
                    {r.flags.length > 0 && <span className="block text-bad-300">{r.flags.join(", ")}</span>}
                  </td>
                  <td className="px-3 py-2">
                    {t && (
                      <input
                        value={t.note}
                        placeholder="why you like him"
                        onChange={(e) => save({ ...targets, [r.id]: { ...t, note: e.target.value } })}
                        className="w-40 rounded border border-white/10 bg-white/5 px-2 py-1 text-xs"
                      />
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {shown.length === 0 && <p className="mt-3 text-sm text-fg-subtle">Nobody here yet.</p>}
    </section>
  );
}
