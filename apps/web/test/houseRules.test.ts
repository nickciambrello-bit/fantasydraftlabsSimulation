import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, JANDO_RULES, type LeagueRules } from "@/lib/leagueRules";
import { HOUSE_RULES, houseRulesFor, toggleHouseRule, withSleeperDefaults, type SleeperFacts } from "@/lib/houseRules";

const jandoSleeper: SleeperFacts = { keepers: 1, divisions: 3, playoffTeams: 8 };
const plain: SleeperFacts = { keepers: 0, divisions: 0, playoffTeams: 6 };
const offAll = (r: LeagueRules, s: SleeperFacts) => HOUSE_RULES.reduce((acc, h) => toggleHouseRule(acc, h.id, false, s), r);

describe("house rules", () => {
  it("every LeagueRules setting belongs to exactly one house rule", () => {
    const keys = HOUSE_RULES.flatMap((h) => h.details.map((d) => d.key));
    expect(new Set(keys).size).toBe(keys.length);
    expect(new Set(keys)).toEqual(new Set(Object.keys(DEFAULT_RULES)));
  });

  it("JandO has keepers, Royal Rumble lottery, loser-bracket order, points wild card and division seeds on", () => {
    const on = HOUSE_RULES.filter((h) => h.isOn(JANDO_RULES)).map((h) => h.id);
    expect(on).toEqual(["keepers", "lottery", "draftOrder", "pointsWildCard", "divisionWinners"]);
  });

  it("a standard league has everything off except keepers from Sleeper", () => {
    const r = withSleeperDefaults(DEFAULT_RULES, plain, false);
    expect(HOUSE_RULES.filter((h) => h.isOn(r))).toEqual([]);
    expect(withSleeperDefaults(DEFAULT_RULES, { ...plain, keepers: 2 }, true).keeperCount).toBe(2);
  });

  it("the form's starting rules leave JandO's saved rules unchanged", () => {
    expect(withSleeperDefaults(JANDO_RULES, jandoSleeper, true)).toEqual(JANDO_RULES);
  });

  it("switching everything off gives the standard rules with no keepers", () => {
    expect(offAll(JANDO_RULES, jandoSleeper)).toEqual({ ...DEFAULT_RULES, keeperCount: 0 });
  });

  it("switching a rule on turns it on, and off again restores the standard values", () => {
    for (const h of HOUSE_RULES) {
      const on = toggleHouseRule({ ...DEFAULT_RULES, keeperCount: 0 }, h.id, true, plain);
      expect(h.isOn(on), h.id).toBe(true);
      const off = toggleHouseRule(on, h.id, false, plain);
      expect(h.isOn(off), h.id).toBe(false);
      expect(off).toEqual({ ...DEFAULT_RULES, keeperCount: 0 });
    }
  });

  it("keepers come on with Sleeper's count", () => {
    expect(toggleHouseRule({ ...DEFAULT_RULES, keeperCount: 0 }, "keepers", true, { ...plain, keepers: 3 }).keeperCount).toBe(3);
  });

  it("hides the division rule when the league has no divisions", () => {
    expect(houseRulesFor(plain).map((h) => h.id)).not.toContain("divisionWinners");
    expect(houseRulesFor(jandoSleeper).map((h) => h.id)).toContain("divisionWinners");
  });
});
