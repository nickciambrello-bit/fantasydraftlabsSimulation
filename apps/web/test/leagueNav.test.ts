import { describe, expect, it } from "vitest";
import { SUB_TABS, sectionForPath, subTabForPath } from "@/lib/leagueNav";

const L = "abc";
const tab = (path: string) => {
  const section = sectionForPath(`/leagues/${L}${path}`, L);
  const i = subTabForPath(`/leagues/${L}${path}`, L, section);
  return i < 0 ? `${section}:none` : `${section}:${SUB_TABS[section][i].label}`;
};

describe("league navigation", () => {
  it("puts every Draft page under one of three tabs", () => {
    expect(SUB_TABS.draft).toHaveLength(3);
    expect(tab("")).toBe("draft:Prep");
    expect(tab("/settings")).toBe("draft:Prep");
    expect(tab("/keepers")).toBe("draft:Prep");
    expect(tab("/keepers/log")).toBe("draft:Prep");
    expect(tab("/history")).toBe("draft:Prep");
    expect(tab("/simulate")).toBe("draft:Mock & plan");
    expect(tab("/mock-draft")).toBe("draft:Mock & plan");
    expect(tab("/draft-slots")).toBe("draft:Mock & plan");
    expect(tab("/draft-plans/123")).toBe("draft:Mock & plan");
    expect(tab("/live-draft/xyz")).toBe("draft:Draft day");
  });

  it("gives Season four tabs, with Track record under none of them", () => {
    expect(SUB_TABS.season.map((t) => t.label)).toEqual(["Lineup", "Waivers", "Playoff plan", "Trades"]);
    expect(tab("/season/playoff-plan")).toBe("season:Playoff plan");
    expect(tab("/season/start-sit")).toBe("season:Lineup");
    expect(tab("/season/trade")).toBe("season:Trades");
    expect(tab("/season/track-record")).toBe("season:none");
  });

  it("keeps Season and Playoffs pages in their sections", () => {
    expect(sectionForPath(`/leagues/${L}/season/waivers`, L)).toBe("season");
    expect(sectionForPath(`/leagues/${L}/playoffs`, L)).toBe("playoffs");
  });
});
