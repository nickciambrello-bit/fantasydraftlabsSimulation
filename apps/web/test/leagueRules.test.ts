import { describe, expect, it } from "vitest";
import {
  DEFAULT_RULES,
  JANDO_RULES,
  PRESETS,
  canKeep,
  describeDraftOrder,
  describeKeeperRules,
  keeperCostRoundFor,
  resolveRules,
  rulesFromSettingsRow,
} from "@/lib/leagueRules";

describe("league rules", () => {
  it("keeps JandO on its own rules before anything is saved", () => {
    expect(resolveRules(null, "1366915864577708032")).toEqual(JANDO_RULES);
    expect(resolveRules(null, "999")).toEqual(DEFAULT_RULES);
  });

  it("lets saved rules override the defaults, one field at a time", () => {
    const r = resolveRules({ draftOrder: "loser-bracket", undraftedPenalty: 3 }, "999");
    expect(r.draftOrder).toBe("loser-bracket");
    expect(r.undraftedPenalty).toBe(3);
    expect(r.lottery).toBe("none");
  });

  it("reads the existing keeper columns", () => {
    expect(rulesFromSettingsRow({ keeper_enabled: false, keeper_count: 2 })?.keeperCount).toBe(0);
    const saved = rulesFromSettingsRow({ keeper_enabled: true, keeper_count: 2, keeper_cost_rule: "round_minus_n", keeper_cost_adjustment: 1, rules: { pointsSeeds: 1 } });
    expect(saved).toMatchObject({ keeperCount: 2, keeperCost: "round_minus_n", keeperCostAdjustment: 1, pointsSeeds: 1 });
    // auction / other rules aren't modelled: fall back to the default cost rule
    expect(rulesFromSettingsRow({ keeper_cost_rule: "auction_value" })?.keeperCost).toBeUndefined();
  });

  it("prices keepers under each cost rule", () => {
    const jando = JANDO_RULES;
    expect(keeperCostRoundFor(jando, 5, 2, 16)).toBe(5); // drafted round 5
    expect(keeperCostRoundFor(jando, undefined, 7, 16)).toBe(9); // undrafted: ADP round + 2
    expect(keeperCostRoundFor(jando, undefined, 15, 16)).toBe(16); // never past the last round
    expect(keeperCostRoundFor({ ...jando, keeperCost: "round_minus_n", keeperCostAdjustment: 2 }, 5, 2, 16)).toBe(3);
    expect(keeperCostRoundFor({ ...jando, keeperCost: "round_minus_n", keeperCostAdjustment: 2 }, 1, 2, 16)).toBe(1);
    expect(keeperCostRoundFor({ ...jando, keeperCost: "flat_round", keeperCostAdjustment: 10 }, 1, 2, 16)).toBe(10);
  });

  it("prices keepers under the newer rules", () => {
    const d = DEFAULT_RULES;
    // ADP round minus N, drafted or not
    expect(keeperCostRoundFor({ ...d, keeperCost: "adp_minus_n", keeperCostAdjustment: 1 }, 9, 4, 16)).toBe(3);
    expect(keeperCostRoundFor({ ...d, keeperCost: "adp_minus_n", keeperCostAdjustment: 0 }, undefined, 4, 16)).toBe(4);
    // undrafted keepers: last round, or a set round
    expect(keeperCostRoundFor({ ...d, undraftedCost: "last_round" }, undefined, 3, 16)).toBe(16);
    expect(keeperCostRoundFor({ ...d, undraftedCost: "flat_round", undraftedRound: 10 }, undefined, 3, 16)).toBe(10);
    expect(keeperCostRoundFor({ ...d, undraftedCost: "flat_round", undraftedRound: 10 }, 6, 3, 16)).toBe(6); // drafted: unchanged
    // escalation: a player already kept once costs N more rounds
    expect(keeperCostRoundFor({ ...d, keeperEscalation: 2, keeperYears: 0 }, 8, 3, 16, 1)).toBe(6);
    expect(keeperCostRoundFor({ ...d, keeperEscalation: 2, keeperYears: 0 }, 8, 3, 16, 0)).toBe(8);
    expect(keeperCostRoundFor({ ...d, keeperEscalation: 5, keeperYears: 0 }, 2, 3, 16, 1)).toBe(1); // never before round 1
  });

  it("knows who can't be kept", () => {
    expect(canKeep(JANDO_RULES, 5, true)).toBe(false); // one-year limit
    expect(canKeep({ ...DEFAULT_RULES, keeperYears: 0 }, 5, true)).toBe(true);
    const noEarly = { ...DEFAULT_RULES, keeperBanRounds: 2 };
    expect(canKeep(noEarly, 2, false)).toBe(false);
    expect(canKeep(noEarly, 3, false)).toBe(true);
    expect(canKeep(noEarly, undefined, false)).toBe(true); // undrafted
  });

  it("older saved rules still load with the new fields at their defaults", () => {
    const r = resolveRules({ draftOrder: "loser-bracket", keeperCost: "same_round", undraftedPenalty: 3 }, "999");
    expect(r).toMatchObject({ undraftedCost: "adp_plus_n", keeperEscalation: 0, keeperBanRounds: 0, lotteryTeams: 0, lotteryPicks: 0, lotteryWeights: [] });
    expect(keeperCostRoundFor(r, undefined, 7, 16)).toBe(10);
  });

  it("every preset describes itself", () => {
    for (const p of PRESETS) {
      expect(describeDraftOrder(p.rules)).toMatch(/\.$/);
      expect(describeKeeperRules(p.rules, 1)).toMatch(/^1 keeper per team/);
    }
    expect(describeDraftOrder({ ...DEFAULT_RULES, lottery: "weighted", lotteryPicks: 4, lotteryWeights: [25, 20, 15] })).toBe(
      "Teams that missed the playoffs pick first, worst record first, then playoff teams by how far they got (champion last), then the teams that missed the playoffs go into a lottery for the top 4 picks with chances 25-20-15 (worst first)."
    );
  });

  it("describes the rules in plain words", () => {
    expect(describeKeeperRules(JANDO_RULES, 1)).toBe(
      "1 keeper per team, kept in the round he was drafted this year (undrafted players: their ADP round plus 2), and a player can only be kept for one year."
    );
  });
});

describe("JandO season-sim rules", () => {
  it("uses the old hard-coded options plus division winners in the top 3", async () => {
    const { rulesSimOptions, rumbleLottery } = await import("@/lib/seasonModel");
    const now = rulesSimOptions(resolveRules(null, "1366915864577708032"), 12);
    expect(now.draftOrder).toBe("loser-bracket");
    expect(now.pointsSeeds).toBe(1);
    expect(now.divisionWinners).toBe("top3"); // matches the Playoffs tab's JandO default
    expect(now.lottery).toEqual(rumbleLottery(12, 3));
    expect(rulesSimOptions(DEFAULT_RULES, 12)).toEqual({ draftOrder: "reverse", lottery: undefined, pointsSeeds: 0, divisionWinners: "off" });
  });

  it("builds a drawing lottery for the teams that missed the playoffs", async () => {
    const { rulesSimOptions, sleeperSimOptions } = await import("@/lib/seasonModel");
    const o = rulesSimOptions({ ...DEFAULT_RULES, lottery: "weighted", lotteryPicks: 3 }, 12, 8);
    expect(o.lottery).toHaveLength(12);
    for (let r = 4; r < 12; r++) expect(o.lottery![r][r]).toBe(1); // only the 4 non-playoff teams draw
    expect(o.lottery![0][0]).toBeGreaterThan(o.lottery![3][0]);
    const eq = rulesSimOptions({ ...DEFAULT_RULES, lottery: "equal", lotteryTeams: 4, lotteryPicks: 1 }, 12, 6);
    expect(eq.lottery![0][0]).toBeCloseTo(0.25, 1);
    expect(sleeperSimOptions({ league_average_match: 1 })).toEqual({ medianGame: true });
    expect(sleeperSimOptions({})).toEqual({});
  });
});
