// House rules: the optional extras a league can switch on beyond what Sleeper
// already knows (keepers, a draft lottery, a points wild card...). Each one is
// a single entry in HOUSE_RULES: what it's called, which LeagueRules values it
// sets when switched on or off, and the few details it asks for. The League
// rules page draws every entry the same way, so adding a house rule means
// adding one entry here (plus, for a brand-new kind of rule, the LeagueRules
// field and the engine code that plays it out).

import { DEFAULT_RULES, DRAFT_ORDERS, type LeagueRules } from "./leagueRules";

/** Facts from Sleeper that decide which house rules make sense and their starting values. */
export type SleeperFacts = { keepers: number; divisions: number; playoffTeams: number };

type Option = { value: string; label: string };
export type Detail = {
  key: keyof LeagueRules;
  label: string | ((r: LeagueRules) => string);
  hint?: string;
  /** Only shown when this is true. */
  showIf?: (r: LeagueRules) => boolean;
} & ({ type: "number"; min: number; max: number } | { type: "select"; options: Option[] } | { type: "numbers"; placeholder: string });

export type HouseRule = {
  id: string;
  title: string;
  /** One line under the switch, so people know whether it applies to them. */
  blurb: string;
  isOn: (r: LeagueRules) => boolean;
  /** Values set when it's switched on (a common version of the rule). */
  turnOn: (r: LeagueRules, s: SleeperFacts) => Partial<LeagueRules>;
  /** Values set when it's switched off. Default: DEFAULT_RULES for every detail key. */
  turnOff?: Partial<LeagueRules>;
  details: Detail[];
  /** Hidden when it can't apply to this league (e.g. no divisions). */
  available?: (s: SleeperFacts) => boolean;
};

const keeperCost = (r: LeagueRules) => r.keeperCost;

export const HOUSE_RULES: HouseRule[] = [
  {
    id: "keepers",
    title: "Keepers",
    blurb: "Teams keep players from one season to the next.",
    isOn: (r) => (r.keeperCount ?? 0) > 0,
    turnOn: (r, s) => ({ keeperCount: s.keepers > 0 ? s.keepers : 1 }),
    turnOff: { keeperCount: 0 },
    details: [
      { key: "keeperCount", label: "Keepers per team", type: "number", min: 1, max: 20 },
      {
        key: "keeperCost",
        label: "A keeper costs",
        type: "select",
        options: [
          { value: "same_round", label: "the round he was drafted" },
          { value: "round_minus_n", label: "the round he was drafted, minus a few" },
          { value: "adp_minus_n", label: "his ADP round (minus a few)" },
          { value: "flat_round", label: "always the same round" },
        ],
      },
      {
        key: "keeperCostAdjustment",
        label: (r) => (r.keeperCost === "flat_round" ? "Round every keeper costs" : r.keeperCost === "adp_minus_n" ? "Rounds earlier than his ADP" : "Rounds earlier"),
        type: "number",
        min: 0,
        max: 20,
        showIf: (r) => keeperCost(r) !== "same_round",
      },
      {
        key: "undraftedCost",
        label: "An undrafted (waiver) keeper costs",
        type: "select",
        options: [
          { value: "adp_plus_n", label: "his ADP round plus a few" },
          { value: "last_round", label: "a last-round pick" },
          { value: "flat_round", label: "a set round" },
        ],
        showIf: (r) => r.keeperCost === "same_round" || r.keeperCost === "round_minus_n",
      },
      {
        key: "undraftedPenalty",
        label: "Rounds after his ADP",
        type: "number",
        min: 0,
        max: 10,
        showIf: (r) => (r.keeperCost === "same_round" || r.keeperCost === "round_minus_n") && r.undraftedCost === "adp_plus_n",
      },
      {
        key: "undraftedRound",
        label: "Round an undrafted keeper costs",
        type: "number",
        min: 1,
        max: 20,
        showIf: (r) => (r.keeperCost === "same_round" || r.keeperCost === "round_minus_n") && r.undraftedCost === "flat_round",
      },
      { key: "keeperYears", label: "Years in a row a player can be kept", hint: "0 = no limit", type: "number", min: 0, max: 10 },
      {
        key: "keeperEscalation",
        label: "Extra rounds earlier each time he's kept again",
        hint: "0 = same cost",
        type: "number",
        min: 0,
        max: 5,
        showIf: (r) => r.keeperYears !== 1 && r.keeperCost !== "round_minus_n",
      },
      { key: "keeperBanRounds", label: "Players drafted in rounds 1 to N can't be kept", hint: "0 = any round", type: "number", min: 0, max: 10 },
    ],
  },
  {
    id: "lottery",
    title: "Draft lottery",
    blurb: "Some or all draft slots are drawn instead of set by the standings.",
    isOn: (r) => r.lottery !== "none",
    turnOn: () => ({ lottery: "weighted", lotteryPicks: 4 }),
    turnOff: { lottery: "none", lotteryTeams: 0, lotteryPicks: 0, lotteryWeights: [], lotteryExtraEntrants: 0 },
    details: [
      {
        key: "lottery",
        label: "Kind of lottery",
        type: "select",
        options: [
          { value: "weighted", label: "Weighted (worse teams get more chances)" },
          { value: "equal", label: "Equal odds" },
          { value: "royal-rumble", label: "Royal Rumble (worst odds enters first)" },
        ],
      },
      { key: "lotteryExtraEntrants", label: "Random wrestlers added", type: "number", min: 0, max: 20, showIf: (r) => r.lottery === "royal-rumble" },
      { key: "lotteryTeams", label: "Teams in the lottery", hint: "0 = everyone who missed the playoffs", type: "number", min: 0, max: 20, showIf: (r) => r.lottery === "weighted" || r.lottery === "equal" },
      { key: "lotteryPicks", label: "Picks drawn", hint: "0 = all of them", type: "number", min: 0, max: 20, showIf: (r) => r.lottery === "weighted" || r.lottery === "equal" },
      { key: "lotteryWeights", label: "Chances per team, worst first", hint: "blank = 6-5-4-3-2-1 style", type: "numbers", placeholder: "e.g. 25, 20, 15, 10", showIf: (r) => r.lottery === "weighted" },
    ],
  },
  {
    id: "draftOrder",
    title: "Different draft order",
    blurb: "Off: worst record picks first and the champion picks last.",
    isOn: (r) => r.draftOrder !== "reverse",
    turnOn: () => ({ draftOrder: "consolation" }),
    turnOff: { draftOrder: "reverse" },
    details: [{ key: "draftOrder", label: "Order", type: "select", options: DRAFT_ORDERS.filter((o) => o.value !== "reverse") }],
  },
  {
    id: "pointsWildCard",
    title: "Wild card by total points",
    blurb: "The last playoff seed (or seeds) goes to the most points among teams that missed on record.",
    isOn: (r) => r.pointsSeeds > 0,
    turnOn: () => ({ pointsSeeds: 1 }),
    turnOff: { pointsSeeds: 0 },
    details: [{ key: "pointsSeeds", label: "Seeds that go to total points", type: "number", min: 1, max: 4 }],
  },
  {
    id: "divisionWinners",
    title: "Division winners get a playoff edge",
    blurb: "Off: seeds go by record only, divisions don't matter.",
    available: (s) => s.divisions > 0,
    isOn: (r) => r.divisionWinners !== "off",
    turnOn: () => ({ divisionWinners: "top3" }),
    turnOff: { divisionWinners: "off" },
    details: [
      {
        key: "divisionWinners",
        label: "Division winners",
        type: "select",
        options: [
          { value: "top3", label: "take the top seeds" },
          { value: "top7", label: "are guaranteed a spot, seeded by record" },
        ],
      },
    ],
  },
];

/** Switches a house rule on or off, returning the new rules. */
export function toggleHouseRule(rules: LeagueRules, id: string, on: boolean, sleeper: SleeperFacts): LeagueRules {
  const rule = HOUSE_RULES.find((h) => h.id === id);
  if (!rule) return rules;
  if (on) return { ...rules, ...rule.turnOn(rules, sleeper) };
  const off: Partial<LeagueRules> = {};
  for (const d of rule.details) (off as Record<string, unknown>)[d.key] = DEFAULT_RULES[d.key];
  return { ...rules, ...off, ...(rule.turnOff ?? {}) };
}

/** House rules this league can use (e.g. the division rule only with divisions). */
export function houseRulesFor(sleeper: SleeperFacts): HouseRule[] {
  return HOUSE_RULES.filter((h) => !h.available || h.available(sleeper));
}

/** Starting rules for the form: keepers come in from Sleeper until the league saves its own. */
export function withSleeperDefaults(rules: LeagueRules, sleeper: SleeperFacts, keepersEnabled: boolean): LeagueRules {
  if (!keepersEnabled) return { ...rules, keeperCount: 0 };
  return { ...rules, keeperCount: rules.keeperCount && rules.keeperCount > 0 ? rules.keeperCount : Math.max(1, sleeper.keepers) };
}
