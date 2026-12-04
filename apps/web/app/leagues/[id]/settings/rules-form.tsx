"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { describeDraftOrder, describeKeeperRules, type LeagueRules } from "@/lib/leagueRules";
import { houseRulesFor, toggleHouseRule, withSleeperDefaults, type SleeperFacts } from "@/lib/houseRules";

// League rules form: Sleeper's settings come in on their own; this is the
// list of optional house rules (lib/houseRules.ts), each a switch with its
// few details. Saves to league_settings (keeper_* columns + `rules` jsonb).
export default function RulesForm({
  leagueId,
  initial,
  keepersEnabled,
  sleeper,
  base,
  medianGame,
}: {
  leagueId: string;
  initial: LeagueRules;
  keepersEnabled: boolean;
  /** What Sleeper says (keepers per team, divisions, playoff teams). */
  sleeper: SleeperFacts;
  /** Columns league_settings needs on first save (from Sleeper). */
  base: { scoring_type: string; scoring_settings: Record<string, number>; roster_positions: string[]; league_size: number; draft_type: string | null };
  /** Sleeper's weekly game against the league median is on. */
  medianGame?: boolean;
}) {
  const router = useRouter();
  const supabase = createClient();
  const [rules, setRules] = useState<LeagueRules>(() => withSleeperDefaults(initial, sleeper, keepersEnabled));
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [weightsText, setWeightsText] = useState(initial.lotteryWeights.join(", "));
  const set = <K extends keyof LeagueRules>(key: K, value: LeagueRules[K]) => setRules((r) => ({ ...r, [key]: value }));
  const keeperCount = rules.keeperCount ?? 0;
  const keepers = keeperCount > 0;

  async function save(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    setMessage(null);
    const row = {
      league_id: leagueId,
      ...base,
      keeper_enabled: keepers,
      keeper_count: keepers ? keeperCount : 0,
      keeper_cost_rule: rules.keeperCost,
      keeper_cost_adjustment: rules.keeperCostAdjustment,
      confirmed: true,
      updated_at: new Date().toISOString(),
    };
    let { error } = await supabase.from("league_settings").upsert({ ...row, rules }, { onConflict: "league_id" });
    let partial = false;
    if (error && /rules/.test(error.message)) {
      // The `rules` column hasn't been added yet (supabase/league-rules.sql): save the keeper part.
      ({ error } = await supabase.from("league_settings").upsert(row, { onConflict: "league_id" }));
      partial = !error;
    }
    setSaving(false);
    if (error) return setMessage({ ok: false, text: error.message });
    setMessage(
      partial
        ? { ok: false, text: "Keeper rule saved. Draft order and playoff rules need one database step first (see the setup note)." }
        : { ok: true, text: "Saved. Every tool now uses these rules." }
    );
    router.refresh();
  }

  const field = "rounded-md border border-white/10 bg-black/30 px-3 py-2 outline-none focus:border-white/30";

  return (
    <form onSubmit={save} className="space-y-4 text-sm">
      <p className="text-fg-muted">
        Everything above came in from Sleeper. Switch on any of these your league also plays with. If yours does something else, tell us and we&apos;ll add it.
      </p>

      {houseRulesFor(sleeper).map((h) => {
        const on = h.isOn(rules);
        return (
          <div key={h.id} className={`rounded-lg border p-4 ${on ? "border-accent-400/40 bg-accent-400/5" : "border-white/10 bg-black/20"}`}>
            <label className="flex cursor-pointer items-start justify-between gap-4">
              <span>
                <span className="block font-medium text-fg">{h.title}</span>
                <span className="block text-xs text-fg-subtle">{h.blurb}</span>
              </span>
              <input
                type="checkbox"
                role="switch"
                checked={on}
                onChange={(e) => {
                  const next = toggleHouseRule(rules, h.id, e.target.checked, sleeper);
                  setRules(next);
                  setWeightsText(next.lotteryWeights.join(", "));
                }}
                className="mt-1 h-5 w-5 accent-accent-400"
              />
            </label>
            {on && (
              <div className="mt-3 space-y-3 border-t border-white/10 pt-3">
                {h.details
                  .filter((d) => !d.showIf || d.showIf(rules))
                  .map((d) => (
                    <Row key={d.key} label={typeof d.label === "function" ? d.label(rules) : d.label} hint={d.hint}>
                      {d.type === "number" ? (
                        <input
                          type="number"
                          min={d.min}
                          max={d.max}
                          value={Number(rules[d.key] ?? 0)}
                          onChange={(e) => set(d.key, Number(e.target.value) as never)}
                          className={`w-20 ${field}`}
                        />
                      ) : d.type === "select" ? (
                        <select value={String(rules[d.key])} onChange={(e) => set(d.key, e.target.value as never)} className={field}>
                          {d.options.map((o) => (
                            <option key={o.value} value={o.value}>
                              {o.label}
                            </option>
                          ))}
                        </select>
                      ) : (
                        <input
                          type="text"
                          inputMode="decimal"
                          placeholder={d.placeholder}
                          value={weightsText}
                          onChange={(e) => {
                            setWeightsText(e.target.value);
                            set(
                              d.key,
                              e.target.value
                                .split(/[,\s]+/)
                                .filter((t) => t.trim() !== "")
                                .map(Number)
                                .filter((x) => Number.isFinite(x) && x >= 0) as never
                            );
                          }}
                          className={`w-48 ${field}`}
                        />
                      )}
                    </Row>
                  ))}
              </div>
            )}
          </div>
        );
      })}

      <div className="rounded-lg border border-accent-400/30 bg-accent-400/5 p-4 text-fg-muted">
        <p className="mb-1 font-medium text-fg">In plain words</p>
        <p>{keepers ? describeKeeperRules(rules, keeperCount) : "No keepers."}</p>
        <p className="mt-1">Draft order: {describeDraftOrder(rules)}</p>
        <p className="mt-1">
          Playoffs:{" "}
          {rules.divisionWinners === "top3"
            ? "division winners take the top seeds, then best records"
            : rules.divisionWinners === "top7"
              ? "division winners are guaranteed a seed, then best records"
              : "seeded by record (points break ties)"}
          {rules.pointsSeeds > 0 ? `, and the last ${rules.pointsSeeds === 1 ? "seed goes" : `${rules.pointsSeeds} seeds go`} to the most points among the rest` : ""}
          {medianGame ? ". Every week each team also plays the league median (from Sleeper)" : ""}.
        </p>
        <p className="mt-2 text-xs text-fg-subtle">Every simulation, keeper value and trade check follows these rules.</p>
      </div>

      {message && <p className={message.ok ? "text-good-400" : "text-warn-300"}>{message.text}</p>}
      <button type="submit" disabled={saving} className="btn-primary disabled:opacity-50">
        {saving ? "Saving..." : "Save league rules"}
      </button>
    </form>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-fg-muted">{label}</span>
      <span className="flex items-center gap-2">
        {children}
        {hint && <span className="text-xs text-fg-subtle">{hint}</span>}
      </span>
    </label>
  );
}
