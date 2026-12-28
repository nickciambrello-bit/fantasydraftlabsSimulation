import { describe, expect, it } from "vitest";
import { adpKeyFor } from "@/lib/draftReview";

describe("adpKeyFor", () => {
  it("picks the ADP column for the league's scoring", () => {
    expect(adpKeyFor({ scoring_settings: { rec: 0.5 }, roster_positions: ["QB", "RB"] })).toBe("adp_half_ppr");
    expect(adpKeyFor({ scoring_settings: { rec: 1 }, roster_positions: ["QB"] })).toBe("adp_ppr");
    expect(adpKeyFor({ scoring_settings: {}, roster_positions: ["QB"] })).toBe("adp_std");
    expect(adpKeyFor({ scoring_settings: { rec: 1 }, roster_positions: ["QB", "SUPER_FLEX"] })).toBe("adp_2qb");
  });
});
