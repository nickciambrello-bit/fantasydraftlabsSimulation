// League rules that Sleeper doesn't know: how next year's draft order is set,
// how keepers are priced and for how long, and how playoff seeds are filled.
// Every tool reads them from here instead of assuming JandO's rules.
//
// Saved per league in league_settings (keeper_* columns + the `rules` jsonb
// column from supabase/league-rules.sql). Until a league saves its own rules
// it gets the defaults below; JandO's league ids get the JandO preset so
// nothing changes for it before the rules are saved.

import type { SupabaseClient } from "@supabase/supabase-js";

export type DraftOrderRule = "reverse" | "loser-bracket";
export type LotteryRule = "none" | "royal-rumble";
export type DivisionWinnersRule = "off" | "top7" | "top3";
export type KeeperCostRule = "same_round" | "round_minus_n" | "flat_round";

export type LeagueRules = {
  /** "reverse": worst record picks first. "loser-bracket": bottom four play a loser bracket (JandO). */
  draftOrder: DraftOrderRule;
  /** A lottery on top of the order. "royal-rumble": a simulated Royal Rumble decides the slots. */
  lottery: LotteryRule;
  /** Royal Rumble only: random wrestlers added to the teams (JandO: 3). */
  lotteryExtraEntrants: number;
  /** Keepers per team; null = use Sleeper's setting. */
  keeperCount: number | null;
  /** What a keeper costs: the round he was drafted, that round minus N, or always round N. */
  keeperCost: KeeperCostRule;
  /** N for round_minus_n / flat_round. */
  keeperCostAdjustment: number;
  /** An undrafted keeper costs his next-season ADP round plus this many rounds. */
  undraftedPenalty: number;
  /** How many years in a row a player can be kept. 0 = no limit. */
  keeperYears: number;
  /** Playoff seeds given to the most points among teams that missed on record (JandO: 1, the 8th seed). */
  pointsSeeds: number;
  /**
   * Division winners: "off" = no edge, "top7" = guaranteed a seed by record,
   * "top3" = they take the top seeds (JandO). Same choice as the Playoffs tab.
   */
  divisionWinners: DivisionWinnersRule;
};

export const DEFAULT_RULES: LeagueRules = {
  draftOrder: "reverse",
  lottery: "none",
  lotteryExtraEntrants: 0,
  keeperCount: null,
  keeperCost: "same_round",
  keeperCostAdjustment: 0,
  undraftedPenalty: 2,
  keeperYears: 1,
  pointsSeeds: 0,
  divisionWinners: "off",
};

export const JANDO_RULES: LeagueRules = {
  draftOrder: "loser-bracket",
  lottery: "royal-rumble",
  lotteryExtraEntrants: 3,
  keeperCount: 1,
  keeperCost: "same_round",
  keeperCostAdjustment: 0,
  undraftedPenalty: 2,
  keeperYears: 1,
  pointsSeeds: 1,
  divisionWinners: "top3",
};

/** Presets a league can start from on the League rules page. */
export const PRESETS: { key: string; label: string; rules: LeagueRules }[] = [
  { key: "standard", label: "Standard (reverse standings, no lottery)", rules: DEFAULT_RULES },
  { key: "jando", label: "JandO (loser bracket + Royal Rumble)", rules: JANDO_RULES },
];

// JandO's Sleeper leagues (2026 and 2025), used only until rules are saved.
const JANDO_LEAGUES = new Set(["1366915864577708032", "1235663542716223488"]);

/** Saved rules (any subset) merged over the right defaults for this league. */
export function resolveRules(saved: Partial<LeagueRules> | null | undefined, sleeperLeagueId?: string): LeagueRules {
  const base = sleeperLeagueId && JANDO_LEAGUES.has(sleeperLeagueId) ? JANDO_RULES : DEFAULT_RULES;
  const out: LeagueRules = { ...base };
  if (!saved) return out;
  for (const key of Object.keys(base) as (keyof LeagueRules)[]) {
    const v = saved[key];
    if (v !== undefined) (out as Record<string, unknown>)[key] = v;
  }
  return out;
}

type SettingsRow = {
  keeper_enabled?: boolean | null;
  keeper_count?: number | null;
  keeper_cost_rule?: string | null;
  keeper_cost_adjustment?: number | null;
  rules?: Partial<LeagueRules> | null;
};

/** Turns a league_settings row into saved rules (null when nothing is saved). */
export function rulesFromSettingsRow(row: SettingsRow | null | undefined): Partial<LeagueRules> | null {
  if (!row) return null;
  const saved: Partial<LeagueRules> = { ...(row.rules ?? {}) };
  if (row.keeper_enabled === false) saved.keeperCount = 0;
  else if (typeof row.keeper_count === "number" && row.keeper_count > 0) saved.keeperCount = row.keeper_count;
  if (row.keeper_cost_rule === "same_round" || row.keeper_cost_rule === "round_minus_n" || row.keeper_cost_rule === "flat_round") {
    saved.keeperCost = row.keeper_cost_rule;
    saved.keeperCostAdjustment = row.keeper_cost_adjustment ?? 0;
  }
  return saved;
}

/** Loads a league's saved rules by its row id. Works before the `rules` column exists. */
export async function fetchSavedRules(supabase: SupabaseClient, leagueRowId: string): Promise<Partial<LeagueRules> | null> {
  const { data, error } = await supabase.from("league_settings").select("*").eq("league_id", leagueRowId).maybeSingle();
  if (error) return null;
  return rulesFromSettingsRow(data as SettingsRow | null);
}

/** Keeper cost round under these rules. `draftedRound` undefined = undrafted (priced from his ADP round). */
export function keeperCostRoundFor(rules: LeagueRules, draftedRound: number | undefined, adpRound: number, draftRounds: number): number {
  const clamp = (r: number) => Math.max(1, Math.min(draftRounds, r));
  if (rules.keeperCost === "flat_round") return clamp(rules.keeperCostAdjustment || draftRounds);
  if (draftedRound === undefined) return clamp(adpRound + rules.undraftedPenalty);
  if (rules.keeperCost === "round_minus_n") return clamp(draftedRound - rules.keeperCostAdjustment);
  return clamp(draftedRound);
}

/** One line in plain words, for the top of the keeper page. */
export function describeKeeperRules(rules: LeagueRules, keepers: number): string {
  const cost =
    rules.keeperCost === "flat_round"
      ? `always costing a round ${rules.keeperCostAdjustment} pick`
      : rules.keeperCost === "round_minus_n"
        ? `kept ${rules.keeperCostAdjustment} round${rules.keeperCostAdjustment === 1 ? "" : "s"} earlier than he was drafted this year`
        : "kept in the round he was drafted this year";
  const undrafted = rules.keeperCost === "flat_round" ? "" : ` (undrafted players: their ADP round plus ${rules.undraftedPenalty})`;
  const years = rules.keeperYears === 0 ? "with no limit on years" : rules.keeperYears === 1 ? "and a player can only be kept for one year" : `for up to ${rules.keeperYears} years in a row`;
  return `${keepers} keeper${keepers === 1 ? "" : "s"} per team, ${cost}${undrafted}, ${years}.`;
}
