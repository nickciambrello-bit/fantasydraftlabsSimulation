import { describe, expect, it } from "vitest";
import { parseDraftRounds } from "@/lib/breakouts";
import { upcomingDraftSeason } from "@/lib/breakoutTargets";

describe("parseDraftRounds", () => {
  it("maps gsis id to NFL draft round", () => {
    const csv = "season,round,pick,team,gsis_id,pfr_player_id\n2025,1,8,CAR,00-0040000,McMiTe00\n2025,4,120,TB,,X\n";
    const m = parseDraftRounds(csv);
    expect(m.get("00-0040000")).toBe(1);
    expect(m.size).toBe(1);
  });
});

describe("upcomingDraftSeason", () => {
  it("is next year once the season has started", () => {
    expect(upcomingDraftSeason(new Date("2026-12-28T00:00:00Z"))).toBe(2027);
    expect(upcomingDraftSeason(new Date("2027-08-20T00:00:00Z"))).toBe(2027);
  });
});
