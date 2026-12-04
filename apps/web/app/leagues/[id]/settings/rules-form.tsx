"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { DRAFT_ORDERS, LOTTERIES, PRESETS, describeDraftOrder, describeKeeperRules, type LeagueRules } from "@/lib/leagueRules";
import type { RawReading } from "@/lib/rulebook";
import RulebookReader from "./rulebook-reader";

// League rules form: keepers, next year's draft order and playoff seeding.
// Saves to league_settings (keeper_* columns + the `rules` jsonb column).
export default function RulesForm({
  leagueId,
  initial,
  keepersEnabled,
  sleeperKeepers,
  base,
  medianGame,
  initialReading,
}: {
  leagueId: string;
  initial: LeagueRules;
  keepersEnabled: boolean;
  /** Keepers per team in Sleeper's own settings. */
  sleeperKeepers: number;
  /** Columns league_settings needs on first save (from Sleeper). */
  base: { scoring_type: string; scoring_settings: Record<string, number>; roster_positions: string[]; league_size: number; draft_type: string | null };
  /** Sleeper's weekly game against the league median is on. */
  medianGame?: boolean;
  /** A rulebook reading passed in a link from the Claude connector, shown for confirmation. */
  initialReading?: RawReading | null;
}) {
  const router = useRouter();
  const supabase = createClient();
  const [rules, setRules] = useState<LeagueRules>(initial);
  const [keepers, setKeepers] = useState(keepersEnabled);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const [weightsText, setWeightsText] = useState(initial.lotteryWeights.join(", "));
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
  type NumKey =
    | "keeperCostAdjustment"
    | "undraftedPenalty"
    | "undraftedRound"
    | "keeperEscalation"
    | "keeperBanRounds"
    | "keeperYears"
    | "pointsSeeds"
    | "lotteryExtraEntrants"
    | "lotteryTeams"
    | "lotteryPicks";
  const num = (key: NumKey, min: number, max: number) => (
    <input type="number" min={min} max={max} value={rules[key]} onChange={(e) => set(key, Number(e.target.value))} className={`w-20 ${field}`} />
  );

  return (
    <form onSubmit={save} className="space-y-6 text-sm">
      <RulebookReader
        leagueId={leagueId}
        current={{ ...rules, keeperCount }}
        keepersEnabled={keepers}
        initialReading={initialReading}
        onApply={(next, on) => {
          setRules(next);
          setKeepers(on);
          setWeightsText(next.lotteryWeights.join(", "));
          setMessage(null);
        }}
      />

      <div>
        <p className="mb-2 text-fg-muted">Start from a preset</p>
        <div className="flex flex-wrap gap-2">
          {PRESETS.map((p) => (
            <button
              key={p.key}
              type="button"
              onClick={() => {
                setRules({ ...p.rules, keeperCount: p.rules.keeperCount ?? rules.keeperCount });
                setKeepers((p.rules.keeperCount ?? 1) > 0);
                setWeightsText(p.rules.lotteryWeights.join(", "));
              }}
              className="rounded-full border border-white/15 px-3 py-1 text-xs hover:border-accent-400/60"
            >
              {p.label}
            </button>
          ))}
        </div>
      </div>

      <fieldset className="space-y-3 rounded-lg border border-white/10 bg-black/20 p-4">
        <legend className="px-1 text-xs font-medium uppercase tracking-wide text-fg-subtle">Keepers</legend>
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
                <option value="adp_minus_n">his ADP round (minus a few rounds)</option>
                <option value="flat_round">always the same round</option>
              </select>
            </Row>
            {rules.keeperCost === "round_minus_n" && <Row label="Rounds earlier">{num("keeperCostAdjustment", 0, 15)}</Row>}
            {rules.keeperCost === "adp_minus_n" && <Row label="Rounds earlier than his ADP" hint="0 = his ADP round">{num("keeperCostAdjustment", 0, 15)}</Row>}
            {rules.keeperCost === "flat_round" && <Row label="Round every keeper costs">{num("keeperCostAdjustment", 1, 20)}</Row>}
            {(rules.keeperCost === "same_round" || rules.keeperCost === "round_minus_n") && (
              <>
                <Row label="An undrafted (waiver) keeper costs">
                  <select value={rules.undraftedCost} onChange={(e) => set("undraftedCost", e.target.value as LeagueRules["undraftedCost"])} className={field}>
                    <option value="adp_plus_n">his ADP round plus a few rounds</option>
                    <option value="last_round">a last-round pick</option>
                    <option value="flat_round">a set round</option>
                  </select>
                </Row>
                {rules.undraftedCost === "adp_plus_n" && (
                  <Row label="Rounds after his ADP" hint="rounds">
                    {num("undraftedPenalty", 0, 10)}
                  </Row>
                )}
                {rules.undraftedCost === "flat_round" && <Row label="Round an undrafted keeper costs">{num("undraftedRound", 1, 20)}</Row>}
              </>
            )}
            <Row label="Years in a row a player can be kept" hint="0 = no limit">
              {num("keeperYears", 0, 10)}
            </Row>
            {rules.keeperYears !== 1 && rules.keeperCost !== "round_minus_n" && (
              <Row label="Extra rounds earlier when he's kept again" hint="0 = same cost">
                {num("keeperEscalation", 0, 5)}
              </Row>
            )}
            <Row label="Players drafted in rounds 1 to N can't be kept" hint="0 = any round">
              {num("keeperBanRounds", 0, 10)}
            </Row>
          </>
        )}
      </fieldset>

      <fieldset className="space-y-3 rounded-lg border border-white/10 bg-black/20 p-4">
        <legend className="px-1 text-xs font-medium uppercase tracking-wide text-fg-subtle">Next year&apos;s draft order</legend>
        <Row label="Order">
          <select value={rules.draftOrder} onChange={(e) => set("draftOrder", e.target.value as LeagueRules["draftOrder"])} className={field}>
            {DRAFT_ORDERS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Row>
        <Row label="Lottery">
          <select value={rules.lottery} onChange={(e) => set("lottery", e.target.value as LeagueRules["lottery"])} className={field}>
            {LOTTERIES.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </select>
        </Row>
        {rules.lottery === "royal-rumble" && <Row label="Random wrestlers added">{num("lotteryExtraEntrants", 0, 20)}</Row>}
        {(rules.lottery === "weighted" || rules.lottery === "equal") && (
          <>
            <Row label="Teams in the lottery" hint="0 = everyone who missed the playoffs">
              {num("lotteryTeams", 0, 20)}
            </Row>
            <Row label="Picks drawn" hint="0 = all of them">
              {num("lotteryPicks", 0, 20)}
            </Row>
          </>
        )}
        {rules.lottery === "weighted" && (
          <Row label="Chances per team, worst first" hint="blank = 6-5-4-3-2-1 style">
            <input
              type="text"
              inputMode="decimal"
              placeholder="e.g. 25, 20, 15, 10"
              value={weightsText}
              onChange={(e) => {
                setWeightsText(e.target.value);
                set(
                  "lotteryWeights",
                  e.target.value
                    .split(/[,\s]+/)
                    .filter((t) => t.trim() !== "")
                    .map(Number)
                    .filter((x) => Number.isFinite(x) && x >= 0)
                );
              }}
              className={`w-48 ${field}`}
            />
          </Row>
        )}
      </fieldset>

      <fieldset className="space-y-3 rounded-lg border border-white/10 bg-black/20 p-4">
        <legend className="px-1 text-xs font-medium uppercase tracking-wide text-fg-subtle">Playoffs</legend>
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
        <p className="mt-2 text-xs text-fg-subtle">Every simulation, keeper value and trade check follows these rules. Missing one of yours? Tell us and we&apos;ll add it.</p>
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
