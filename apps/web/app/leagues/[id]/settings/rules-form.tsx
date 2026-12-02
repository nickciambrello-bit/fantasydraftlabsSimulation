"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { PRESETS, type LeagueRules } from "@/lib/leagueRules";

// League rules form: keepers, next year's draft order and playoff seeding.
// Saves to league_settings (keeper_* columns + the `rules` jsonb column).
export default function RulesForm({
  leagueId,
  initial,
  keepersEnabled,
  sleeperKeepers,
  base,
}: {
  leagueId: string;
  initial: LeagueRules;
  keepersEnabled: boolean;
  /** Keepers per team in Sleeper's own settings. */
  sleeperKeepers: number;
  /** Columns league_settings needs on first save (from Sleeper). */
  base: { scoring_type: string; scoring_settings: Record<string, number>; roster_positions: string[]; league_size: number; draft_type: string | null };
}) {
  const router = useRouter();
  const supabase = createClient();
  const [rules, setRules] = useState<LeagueRules>(initial);
  const [keepers, setKeepers] = useState(keepersEnabled);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const set = <K extends keyof LeagueRules>(key: K, value: LeagueRules[K]) => setRules((r) => ({ ...r, [key]: value }));
  const keeperCount = rules.keeperCount ?? sleeperKeepers;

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
    let { error } = await supabase.from("league_settings").upsert({ ...row, rules: { ...rules, keeperCount: keepers ? keeperCount : 0 } }, { onConflict: "league_id" });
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
  const num = (key: "keeperCostAdjustment" | "undraftedPenalty" | "keeperYears" | "pointsSeeds" | "lotteryExtraEntrants", min: number, max: number) => (
    <input type="number" min={min} max={max} value={rules[key]} onChange={(e) => set(key, Number(e.target.value))} className={`w-20 ${field}`} />
  );

  return (
    <form onSubmit={save} className="space-y-6 text-sm">
      <div>
        <p className="mb-2 text-white/60">Start from a preset</p>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => {
                setRules({ ...p.rules, keeperCount: p.rules.keeperCount ?? rules.keeperCount });
                setKeepers((p.rules.keeperCount ?? 1) > 0);
              }}
              className="rounded-full border border-white/15 px-3 py-1 text-xs hover:border-emerald-400/60"
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <fieldset className="space-y-3 rounded-lg border border-white/10 bg-black/20 p-4">
        <legend className="px-1 text-xs font-medium uppercase tracking-wide text-white/40">Keepers</legend>
        <label className="flex items-center gap-2">
          <input type="checkbox" checked={keepers} onChange={(e) => setKeepers(e.target.checked)} />
          This league uses keepers
        </label>
        {keepers && (
          <>
            <Row label="Keepers per team">
              <input type="number" min={1} max={20} value={keeperCount} onChange={(e) => set("keeperCount", Number(e.target.value))} className={`w-20 ${field}`} />
            </Row>
            <Row label="A keeper costs">
              <select value={rules.keeperCost} onChange={(e) => set("keeperCost", e.target.value as LeagueRules["keeperCost"])} className={field}>
                <option value="same_round">the round he was drafted this year</option>
                <option value="round_minus_n">that round, minus a few rounds</option>
                <option value="flat_round">always the same round</option>
              </select>
            </Row>
            {rules.keeperCost === "round_minus_n" && <Row label="Rounds earlier">{num("keeperCostAdjustment", 0, 15)}</Row>}
            {rules.keeperCost === "flat_round" && <Row label="Round every keeper costs">{num("keeperCostAdjustment", 1, 20)}</Row>}
            {rules.keeperCost !== "flat_round" && (
              <Row label="Undrafted players cost their ADP round plus" hint="rounds">
                {num("undraftedPenalty", 0, 10)}
              </Row>
            )}
            <Row label="Years in a row a player can be kept" hint="0 = no limit">
              {num("keeperYears", 0, 10)}
            </Row>
          </>
        )}
      </fieldset>

      <fieldset className="space-y-3 rounded-lg border border-white/10 bg-black/20 p-4">
        <legend className="px-1 text-xs font-medium uppercase tracking-wide text-white/40">Next year&apos;s draft order</legend>
        <Row label="Order">
          <select value={rules.draftOrder} onChange={(e) => set("draftOrder", e.target.value as LeagueRules["draftOrder"])} className={field}>
            <option value="reverse">Reverse standings (worst team picks first)</option>
            <option value="loser-bracket">Loser bracket (bottom 4 play; last-place loser picks last)</option>
          </select>
        </Row>
        <Row label="Lottery">
          <select value={rules.lottery} onChange={(e) => set("lottery", e.target.value as LeagueRules["lottery"])} className={field}>
            <option value="none">No lottery</option>
            <option value="royal-rumble">Royal Rumble (worst odds enters first)</option>
          </select>
        </Row>
        {rules.lottery === "royal-rumble" && <Row label="Random wrestlers added">{num("lotteryExtraEntrants", 0, 20)}</Row>}
      </fieldset>

      <fieldset className="space-y-3 rounded-lg border border-white/10 bg-black/20 p-4">
        <legend className="px-1 text-xs font-medium uppercase tracking-wide text-white/40">Playoffs</legend>
        <Row label="Last playoff seeds that go to the most points (not record)" hint="0 = all by record">
          {num("pointsSeeds", 0, 4)}
        </Row>
        <Row label="Division winners" hint="ignored if your league has no divisions">
          <select value={rules.divisionWinners} onChange={(e) => set("divisionWinners", e.target.value as LeagueRules["divisionWinners"])} className={field}>
            <option value="off">get nothing extra</option>
            <option value="top7">are guaranteed a seed by record</option>
            <option value="top3">get the top seeds</option>
          </select>
        </Row>
      </fieldset>

      {message && <p className={message.ok ? "text-emerald-400" : "text-amber-300"}>{message.text}</p>}
      <button type="submit" disabled={saving} className="btn-primary disabled:opacity-50">
        {saving ? "Saving..." : "Save league rules"}
      </button>
    </form>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-wrap items-center justify-between gap-2">
      <span className="text-white/70">{label}</span>
      <span className="flex items-center gap-2">
        {children}
        {hint && <span className="text-xs text-white/40">{hint}</span>}
      </span>
    </label>
  );
}
