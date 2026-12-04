// League rules that Sleeper doesn't know: how next year's draft order is set,
// how keepers are priced and for how long, and how playoff seeds are filled.
// Every tool reads them from here instead of assuming JandO's rules.
//
// Saved per league in league_settings (keeper_* columns + the `rules` jsonb
// column from supabase/league-rules.sql). Until a league saves its own rules
// it gets the defaults below; JandO's league ids get the JandO preset so
// nothing changes for it before the rules are saved.

import type { SupabaseClient } from "@supabase/supabase-js";
import type { DraftOrderRule } from "@fantasy-labs/engine";

export type { DraftOrderRule };
export type LotteryRule = "none" | "royal-rumble" | "weighted" | "equal";
export type DivisionWinnersRule = "off" | "top7" | "top3";
export type KeeperCostRule = "same_round" | "round_minus_n" | "flat_round" | "adp_minus_n";
export type UndraftedCostRule = "adp_plus_n" | "last_round" | "flat_round";

export const DRAFT_ORDERS: { value: DraftOrderRule; label: string }[] = [
  { value: "reverse", label: "Reverse standings, playoff teams by finish (champion picks last)" },
  { value: "standings", label: "Reverse regular-season standings (playoffs don't matter)" },
  { value: "points", label: "Fewest points scored picks first" },
  { value: "consolation", label: "Consolation bracket winner picks first" },
  { value: "loser-bracket", label: "Loser bracket (bottom 4 play; last-place loser picks last)" },
  { value: "random", label: "Random draw every year" },
];
export const LOTTERIES: { value: LotteryRule; label: string }[] = [
  { value: "none", label: "No lottery" },
  { value: "weighted", label: "Weighted lottery (worse teams get more chances)" },
  { value: "equal", label: "Equal-odds lottery" },
  { value: "royal-rumble", label: "Royal Rumble (worst odds enters first)" },
];

export type LeagueRules = {
  /** "reverse": worst record picks first. "loser-bracket": bottom four play a loser bracket (JandO). */
  draftOrder: DraftOrderRule;
  /**
   * A lottery on top of the order. "royal-rumble": a simulated Royal Rumble decides the slots.
   * "weighted" / "equal": a drawing for the first picks among the lottery teams.
   */
  lottery: LotteryRule;
  /** Weighted / equal lottery: how many teams are in it, first in the order first. 0 = every team that missed the playoffs. */
  lotteryTeams: number;
  /** Weighted / equal lottery: how many picks are drawn. 0 = all of the lottery teams' picks. */
  lotteryPicks: number;
  /** Weighted lottery: chances per lottery team, worst first (any units, e.g. 25, 20, 15). Empty = 6-5-4-3-2-1 style. */
  lotteryWeights: number[];
  /** Royal Rumble only: random wrestlers added to the teams (JandO: 3). */
  lotteryExtraEntrants: number;
  /** Keepers per team; null = use Sleeper's setting. */
  keeperCount: number | null;
  /** What a keeper costs: the round he was drafted, that round minus N, always round N, or his ADP round minus N. */
  keeperCost: KeeperCostRule;
  /** N for round_minus_n / flat_round / adp_minus_n. */
  keeperCostAdjustment: number;
  /**
   * Keeping a player who was already kept this year costs this many rounds
   * earlier on top of the cost rule (0 = no extra). Not needed with "round
   * minus N", which already gets earlier every year since his keeper round
   * becomes his drafted round.
   */
  keeperEscalation: number;
  /** Players drafted in rounds 1 to N can't be kept (0 = any round). */
  keeperBanRounds: number;
  /** What an undrafted (waiver) keeper costs: ADP round plus N, the last round, or a fixed round. */
  undraftedCost: UndraftedCostRule;
  /** N for adp_plus_n: an undrafted keeper costs his next-season ADP round plus this many rounds. */
  undraftedPenalty: number;
  /** Round for undraftedCost "flat_round". */
  undraftedRound: number;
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
  lotteryTeams: 0,
  lotteryPicks: 0,
  lotteryWeights: [],
  lotteryExtraEntrants: 0,
  keeperCount: null,
  keeperCost: "same_round",
  keeperCostAdjustment: 0,
  keeperEscalation: 0,
  keeperBanRounds: 0,
  undraftedCost: "adp_plus_n",
  undraftedPenalty: 2,
  undraftedRound: 0,
  keeperYears: 1,
  pointsSeeds: 0,
  divisionWinners: "off",
};

export const JANDO_RULES: LeagueRules = {
  ...DEFAULT_RULES,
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
  {
    key: "lottery",
    label: "Lottery for non-playoff teams (top 4 picks drawn)",
    rules: { ...DEFAULT_RULES, lottery: "weighted", lotteryPicks: 4 },
  },
  {
    key: "anti-tank",
    label: "No tanking (consolation winner picks first)",
    rules: { ...DEFAULT_RULES, draftOrder: "consolation" },
  },
  {
    key: "escalating",
    label: "Escalating keepers (1 round earlier each year, up to 3 years)",
    rules: { ...DEFAULT_RULES, keeperCost: "round_minus_n", keeperCostAdjustment: 1, keeperYears: 3, undraftedCost: "last_round" },
  },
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
  if (row.keeper_cost_rule === "same_round" || row.keeper_cost_rule === "round_minus_n" || row.keeper_cost_rule === "flat_round" || row.keeper_cost_rule === "adp_minus_n") {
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

/**
 * Keeper cost round under these rules. `draftedRound` undefined = undrafted
 * (priced by the undrafted rule from his ADP round). `yearsKept` = how many
 * years in a row he has already been kept (each adds keeperEscalation rounds).
 */
export function keeperCostRoundFor(rules: LeagueRules, draftedRound: number | undefined, adpRound: number, draftRounds: number, yearsKept = 0): number {
  const clamp = (r: number) => Math.max(1, Math.min(draftRounds, r));
  const escalation = Math.max(0, yearsKept) * (rules.keeperEscalation ?? 0);
  let base: number;
  if (rules.keeperCost === "flat_round") base = rules.keeperCostAdjustment || draftRounds;
  else if (rules.keeperCost === "adp_minus_n") base = adpRound - rules.keeperCostAdjustment;
  else if (draftedRound === undefined) {
    const rule = rules.undraftedCost ?? "adp_plus_n";
    base = rule === "last_round" ? draftRounds : rule === "flat_round" ? rules.undraftedRound || draftRounds : adpRound + rules.undraftedPenalty;
  } else if (rules.keeperCost === "round_minus_n") base = draftedRound - rules.keeperCostAdjustment;
  else base = draftedRound;
  return clamp(base - escalation);
}

/**
 * Whether a player can be kept: not past the keeper-years limit (only this
 * year's keepers are known, so a 1-year limit is the one checked) and not
 * drafted in a banned early round.
 */
export function canKeep(rules: LeagueRules, draftedRound: number | undefined, keptThisYear: boolean): boolean {
  if (rules.keeperYears === 1 && keptThisYear) return false;
  if (draftedRound !== undefined && !keptThisYear && draftedRound <= (rules.keeperBanRounds ?? 0)) return false;
  return true;
}

/** Next year's draft order and lottery in plain words. */
export function describeDraftOrder(rules: LeagueRules): string {
  const order: Record<DraftOrderRule, string> = {
    reverse: "teams that missed the playoffs pick first, worst record first, then playoff teams by how far they got (champion last)",
    standings: "reverse regular-season standings, ignoring the playoffs",
    points: "fewest regular-season points picks first",
    consolation: "teams that missed the playoffs play a consolation bracket and its winner picks first; then worst record first, champion last",
    "loser-bracket": "the bottom four play a loser bracket (the last-place game's winner gets the best spot and its loser the worst), then worst finish to best",
    random: "a random draw",
  };
  let text = order[rules.draftOrder] ?? order.reverse;
  if (rules.lottery === "royal-rumble") text += `, then a Royal Rumble sets the slots (worst odds enters first, plus ${rules.lotteryExtraEntrants} random wrestlers)`;
  if (rules.lottery === "weighted" || rules.lottery === "equal") {
    const who = rules.lotteryTeams > 0 ? `the first ${rules.lotteryTeams} teams in that order` : "the teams that missed the playoffs";
    const picks = rules.lotteryPicks > 0 ? `the top ${rules.lotteryPicks} pick${rules.lotteryPicks === 1 ? "" : "s"}` : "their picks";
    const odds =
      rules.lottery === "equal"
        ? "equal odds"
        : rules.lotteryWeights.length
          ? `chances ${rules.lotteryWeights.join("-")} (worst first)`
          : "worse teams getting more chances";
    text += `, then ${who} go into a lottery for ${picks} with ${odds}`;
  }
  return text.charAt(0).toUpperCase() + text.slice(1) + ".";
}

/** One line in plain words, for the top of the keeper page. */
export function describeKeeperRules(rules: LeagueRules, keepers: number): string {
  const n = rules.keeperCostAdjustment;
  const cost =
    rules.keeperCost === "flat_round"
      ? `always costing a round ${n} pick`
      : rules.keeperCost === "adp_minus_n"
        ? n > 0
          ? `costing ${n} round${n === 1 ? "" : "s"} earlier than his ADP`
          : "costing his ADP round"
        : rules.keeperCost === "round_minus_n"
          ? `kept ${n} round${n === 1 ? "" : "s"} earlier than he was drafted this year`
          : "kept in the round he was drafted this year";
  const u = rules.undraftedCost ?? "adp_plus_n";
  const undraftedText =
    u === "last_round" ? "the last round" : u === "flat_round" ? `round ${rules.undraftedRound || "last"}` : `their ADP round plus ${rules.undraftedPenalty}`;
  const undrafted = rules.keeperCost === "flat_round" || rules.keeperCost === "adp_minus_n" ? "" : ` (undrafted players: ${undraftedText})`;
  const esc = rules.keeperEscalation > 0 && rules.keeperYears !== 1 ? `, ${rules.keeperEscalation} round${rules.keeperEscalation === 1 ? "" : "s"} earlier for each extra year he's kept` : "";
  const ban = rules.keeperBanRounds > 0 ? `, no keeping players drafted in round${rules.keeperBanRounds === 1 ? " 1" : `s 1-${rules.keeperBanRounds}`}` : "";
  const years = rules.keeperYears === 0 ? "with no limit on years" : rules.keeperYears === 1 ? "and a player can only be kept for one year" : `for up to ${rules.keeperYears} years in a row`;
  return `${keepers} keeper${keepers === 1 ? "" : "s"} per team, ${cost}${undrafted}${esc}${ban}, ${years}.`;
}
