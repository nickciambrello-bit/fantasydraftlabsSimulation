import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, JANDO_RULES, describeKeeperRules, keeperCostRoundFor, resolveRules, rulesFromSettingsRow } from "@/lib/leagueRules";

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
});
