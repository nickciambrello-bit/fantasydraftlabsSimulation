import { describe, expect, it } from "vitest";
import { LEAGUE_SECTIONS, SUB_TABS, sectionForPath, subTabForPath, withStickyParams } from "@/lib/leagueNav";

const L = "abc";
const tab = (path: string) => {
  const section = sectionForPath(`/leagues/${L}${path}`, L);
  const i = subTabForPath(`/leagues/${L}${path}`, L, section);
  return i < 0 ? `${section}:none` : `${section}:${SUB_TABS[section][i].label}`;
};

describe("league navigation", () => {
  it("gives every Draft tool its own tab (no third row of tabs)", () => {
    expect(SUB_TABS.draft.map((t) => t.label)).toEqual(["Prep", "Keepers", "Draft plan", "Pick your slot", "Mock draft", "Draft day"]);
    expect(tab("")).toBe("draft:Prep");
    expect(tab("/settings")).toBe("draft:Prep");
    expect(tab("/history")).toBe("draft:Prep");
    expect(tab("/draft-review")).toBe("draft:Prep");
    expect(tab("/breakouts")).toBe("draft:Prep");
    expect(tab("/keepers")).toBe("draft:Keepers");
    expect(tab("/keepers/log")).toBe("draft:Keepers");
    expect(tab("/simulate")).toBe("draft:Draft plan");
    expect(tab("/draft-plans/123")).toBe("draft:Draft plan");
    expect(tab("/draft-slots")).toBe("draft:Pick your slot");
    expect(tab("/mock-draft")).toBe("draft:Mock draft");
    expect(tab("/live-draft/xyz")).toBe("draft:Draft day");
  });

  it("keeps the picked team when switching Season tabs", () => {
    const q = new URLSearchParams("team=5&week=12&pos=WR");
    expect(withStickyParams("/leagues/x/season/waivers", "season", q)).toBe("/leagues/x/season/waivers?team=5");
    expect(withStickyParams("/leagues/x/simulate", "draft", q)).toBe("/leagues/x/simulate");
    expect(withStickyParams("/leagues/x/season/trade", "season", new URLSearchParams())).toBe("/leagues/x/season/trade");
  });

  it("gives Season its tabs, with Track record under none of them", () => {
    expect(SUB_TABS.season.map((t) => t.label)).toEqual(["Lineup", "Matchup", "Waivers", "Playoff plan", "Trades", "Compare"]);
    expect(tab("/season/matchup")).toBe("season:Matchup");
    expect(tab("/season/playoff-plan")).toBe("season:Playoff plan");
    expect(tab("/season/start-sit")).toBe("season:Lineup");
    expect(tab("/season/trade")).toBe("season:Trades");
    expect(tab("/season/compare")).toBe("season:Compare");
    expect(tab("/season/track-record")).toBe("season:none");
  });

  it("has three sections, with no Trash talk", () => {
    expect(LEAGUE_SECTIONS.map((x) => x.label)).toEqual(["Draft", "Season", "Playoffs"]);
  });

  it("keeps Season and Playoffs pages in their sections", () => {
    expect(sectionForPath(`/leagues/${L}/season/waivers`, L)).toBe("season");
    expect(sectionForPath(`/leagues/${L}/playoffs`, L)).toBe("playoffs");
  });
});
