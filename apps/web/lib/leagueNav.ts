// League navigation: the sections (Draft, Season, Playoffs, Trash talk) and the
// tabs inside each. Kept out of the client component so it can be tested.

export const LEAGUE_SECTIONS = [
  { key: "draft", label: "Draft", path: "" },
  { key: "season", label: "Season", path: "/season/start-sit" },
  { key: "playoffs", label: "Playoffs", path: "/playoffs" },
  { key: "banter", label: "Trash talk", path: "/trash-talk" },
] as const;

export type LeagueSectionKey = (typeof LEAGUE_SECTIONS)[number]["key"];

// Any league page that isn't under /season or /playoffs belongs to Draft,
// so the existing pre-draft pages need no changes to land in that section.
export function sectionForPath(pathname: string, leagueId: string): LeagueSectionKey {
  const rest = pathname.slice(`/leagues/${leagueId}`.length);
  if (rest === "/season" || rest.startsWith("/season/")) return "season";
  if (rest === "/playoffs" || rest.startsWith("/playoffs/")) return "playoffs";
  if (rest === "/trash-talk" || rest.startsWith("/trash-talk/")) return "banter";
  return "draft";
}

// Second row: one tab per tool, so every main tool is one click away from any
// league page and there is never a third row of tabs.
// `match` lists the paths (after /leagues/[id]) that light the tab up.
type SubTab = { label: string; path: string; match: string[] };
export const SUB_TABS: Record<LeagueSectionKey, SubTab[]> = {
  draft: [
    { label: "Prep", path: "", match: ["", "/settings", "/history"] },
    { label: "Keepers", path: "/keepers", match: ["/keepers"] },
    { label: "Draft plan", path: "/simulate", match: ["/simulate", "/draft-plans"] },
    { label: "Pick your slot", path: "/draft-slots", match: ["/draft-slots"] },
    { label: "Mock draft", path: "/mock-draft", match: ["/mock-draft"] },
    { label: "Draft day", path: "/live-draft", match: ["/live-draft"] },
  ],
  season: [
    { label: "Lineup", path: "/season/start-sit", match: ["/season/start-sit"] },
    { label: "Waivers", path: "/season/waivers", match: ["/season/waivers"] },
    { label: "Playoff plan", path: "/season/playoff-plan", match: ["/season/playoff-plan"] },
    { label: "Trades", path: "/season/trade", match: ["/season/trade"] },
    { label: "Compare", path: "/season/compare", match: ["/season/compare"] },
  ],
  playoffs: [],
  banter: [],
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


// Query values that should follow you between tabs of a section, so picking a
// team on Lineup keeps that team on Waivers, Playoff plan and Trades.
export const STICKY_PARAMS: Record<LeagueSectionKey, string[]> = {
  draft: [],
  season: ["team"],
  playoffs: [],
  banter: [],
};

export function withStickyParams(href: string, section: LeagueSectionKey, current: URLSearchParams | null): string {
  if (!current) return href;
  const keep = new URLSearchParams();
  for (const key of STICKY_PARAMS[section]) {
    const v = current.get(key);
    if (v) keep.set(key, v);
  }
  const q = keep.toString();
  return q ? `${href}?${q}` : href;
}
