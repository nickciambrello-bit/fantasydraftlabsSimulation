// League navigation: the three sections (Draft, Season, Playoffs) and the
// tabs inside each. Kept out of the client component so it can be tested.

export const LEAGUE_SECTIONS = [
  { key: "draft", label: "Draft", path: "" },
  { key: "season", label: "Season", path: "/season/start-sit" },
  { key: "playoffs", label: "Playoffs", path: "/playoffs" },
] as const;

export type LeagueSectionKey = (typeof LEAGUE_SECTIONS)[number]["key"];

// Any league page that isn't under /season or /playoffs belongs to Draft,
// so the existing pre-draft pages need no changes to land in that section.
export function sectionForPath(pathname: string, leagueId: string): LeagueSectionKey {
  const rest = pathname.slice(`/leagues/${leagueId}`.length);
  if (rest === "/season" || rest.startsWith("/season/")) return "season";
  if (rest === "/playoffs" || rest.startsWith("/playoffs/")) return "playoffs";
  return "draft";
}

// Second row: one tab per question, so nothing sits more than one click deep.
// `match` lists the paths (after /leagues/[id]) that light the tab up.
type SubTab = { label: string; path: string; match: string[] };
export const SUB_TABS: Record<LeagueSectionKey, SubTab[]> = {
  draft: [
    { label: "Prep", path: "", match: ["", "/settings", "/keepers", "/history"] },
    { label: "Mock & plan", path: "/simulate", match: ["/simulate", "/draft-slots", "/mock-draft", "/draft-plans"] },
    { label: "Draft day", path: "/live-draft", match: ["/live-draft"] },
  ],
  season: [
    { label: "Lineup", path: "/season/start-sit", match: ["/season/start-sit"] },
    { label: "Waivers", path: "/season/waivers", match: ["/season/waivers"] },
    { label: "Playoff plan", path: "/season/playoff-plan", match: ["/season/playoff-plan"] },
    { label: "Trades", path: "/season/trade", match: ["/season/trade"] },
  ],
  playoffs: [],
};

export function subTabForPath(pathname: string, leagueId: string, section: LeagueSectionKey): number {
  const rest = pathname.slice(`/leagues/${leagueId}`.length).replace(/\/$/, "");
  const tabs = SUB_TABS[section];
  // Longest match wins, so "" (Prep) only matches the hub itself.
  let best = -1;
  let bestLen = -1;
  tabs.forEach((tab, i) => {
    for (const m of tab.match) {
      const hit = m === "" ? rest === "" : rest === m || rest.startsWith(`${m}/`);
      if (hit && m.length > bestLen) {
        best = i;
        bestLen = m.length;
      }
    }
  });
  return best;
}

