import { describe, expect, it } from "vitest";
import { DEFAULT_RULES, JANDO_RULES } from "@/lib/leagueRules";
import { buildProposal, decodeReading, encodeReading, parseValue, READING_SCHEMA, RULE_KEYS, settingsGuide, type RawReading } from "@/lib/rulebook";

const empty: RawReading = { settings: [], unsupported: [], unclear: [] };

describe("rulebook reading", () => {
  it("covers every LeagueRules field plus keepersEnabled", () => {
    expect(new Set(RULE_KEYS)).toEqual(new Set([...Object.keys(DEFAULT_RULES), "keepersEnabled"]));
    expect(READING_SCHEMA.properties.settings.items.properties.key.enum).toEqual(RULE_KEYS);
    for (const k of RULE_KEYS) expect(settingsGuide()).toContain(`- ${k} (`);
  });

  it("an empty reading changes nothing", () => {
    const p = buildProposal(empty, JANDO_RULES, true);
    expect(p.rules).toEqual(JANDO_RULES);
    expect(p.keepersEnabled).toBe(true);
    expect(p.changes).toEqual([]);
  });

  it("maps JandO's written rules onto the JandO preset exactly", () => {
    const reading: RawReading = {
      settings: [
        { key: "keeperCount", value: "1", quote: "Each team may keep one player" },
        { key: "keeperCost", value: "same_round", quote: "at the round he was drafted" },
        { key: "undraftedCost", value: "adp_plus_n", quote: "undrafted: ADP round + 2" },
        { key: "undraftedPenalty", value: "2", quote: "undrafted: ADP round + 2" },
        { key: "keeperYears", value: "1", quote: "one year only" },
        { key: "draftOrder", value: "loser-bracket", quote: "bottom four play a loser bracket" },
        { key: "lottery", value: "royal-rumble", quote: "Royal Rumble" },
        { key: "lotteryExtraEntrants", value: "3", quote: "plus 3 random wrestlers" },
        { key: "pointsSeeds", value: "1", quote: "8th seed goes to most points" },
        { key: "divisionWinners", value: "top3", quote: "division winners get the top 3 seeds" },
      ],
      unsupported: [],
      unclear: [],
    };
    const p = buildProposal(reading, DEFAULT_RULES, false);
    expect(p.rules).toEqual(JANDO_RULES);
    expect(p.keepersEnabled).toBe(true);
    expect(p.rejected).toEqual([]);
    expect(p.changes.find((c) => c.key === "lottery")).toMatchObject({ from: "No lottery", quote: "Royal Rumble" });
  });

  it("drops bad values and never applies them", () => {
    const p = buildProposal(
      {
        settings: [
          { key: "draftOrder", value: "auction", quote: "auction draft" },
          { key: "keeperCount", value: "2.5", quote: "two and a half" },
          { key: "pointsSeeds", value: "40", quote: "40 seeds" },
          { key: "madeUp", value: "1", quote: "x" },
        ],
        unsupported: [{ quote: "Keepers cost last year's price + $5", why: "Auction keepers aren't modeled." }, { quote: "", why: "" }],
        unclear: [],
      },
      DEFAULT_RULES,
      false
    );
    expect(p.rules).toEqual(DEFAULT_RULES);
    expect(p.changes).toEqual([]);
    expect(p.rejected).toHaveLength(4);
    expect(p.unsupported).toHaveLength(1);
  });

  it("a keeper count of 0 turns keepers off; a positive one turns them on", () => {
    expect(buildProposal({ ...empty, settings: [{ key: "keeperCount", value: "0", quote: "no keepers" }] }, JANDO_RULES, true).keepersEnabled).toBe(false);
    expect(buildProposal({ ...empty, settings: [{ key: "keeperCount", value: "3", quote: "3 keepers" }] }, DEFAULT_RULES, false).keepersEnabled).toBe(true);
  });

  it("parses each kind of value", () => {
    expect(parseValue("lotteryWeights", "25, 20, 15")).toEqual({ ok: true, value: [25, 20, 15] });
    expect(parseValue("keepersEnabled", "Yes")).toEqual({ ok: true, value: true });
    expect(parseValue("lottery", "Weighted")).toEqual({ ok: true, value: "weighted" });
    expect(parseValue("keeperYears", "-1").ok).toBe(false);
  });

  it("round-trips a reading through a link", () => {
    const r: RawReading = { settings: [{ key: "lottery", value: "equal", quote: "équal odds — all non-playoff teams" }], unsupported: [], unclear: [{ quote: "q", question: "?" }] };
    expect(decodeReading(encodeReading(r))).toEqual(r);
    expect(decodeReading("not-base64!")).toBeNull();
    expect(decodeReading(undefined)).toBeNull();
  });
});
