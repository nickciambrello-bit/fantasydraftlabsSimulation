import { describe, expect, it } from "vitest";
import { ageFactor, ageOnSeasonStart, ageRange } from "../src";

describe("age curves", () => {
  it("computes age on 1 September of the season", () => {
    expect(ageOnSeasonStart("1996-06-07", 2026)).toBeCloseTo(30.23, 1);
    expect(ageOnSeasonStart(null, 2026)).toBeNull();
    expect(ageOnSeasonStart("not a date", 2026)).toBeNull();
  });

  it("trims older RBs and WRs and lifts young ones", () => {
    expect(ageFactor("RB", 30)).toBeLessThan(0.9);
    expect(ageFactor("RB", 24)).toBeGreaterThan(1);
    expect(ageFactor("WR", 31)).toBeLessThan(ageFactor("WR", 25));
    // monotone decline after the peak for RBs
    for (let a = 26; a < 34; a++) expect(ageFactor("RB", a + 1)).toBeLessThanOrEqual(ageFactor("RB", a) + 1e-9);
  });

  it("leaves QB, TE, kickers and unknown ages unchanged", () => {
    expect(ageFactor("QB", 38)).toBe(1);
    expect(ageFactor("TE", 34)).toBe(1);
    expect(ageFactor("K", 40)).toBe(1);
    expect(ageFactor("RB", null)).toBe(1);
  });

  it("gives a range around the expected value", () => {
    const r = ageRange("RB", 24)!;
    expect(r.low).toBeLessThan(1);
    expect(r.high).toBeGreaterThan(1);
    expect(ageRange("K", 30)).toBeNull();
  });
});
