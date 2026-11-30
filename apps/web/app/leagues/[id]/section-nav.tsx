"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";

export const LEAGUE_SECTIONS = [
  { key: "draft", label: "Draft", path: "" },
  { key: "season", label: "Season", path: "/season" },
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

const ICONS: Record<LeagueSectionKey, string> = {
  draft: "M4 6h16M4 12h10M4 18h7",
  season: "M8 7V3m8 4V3M4 11h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
  playoffs: "M8 21h8m-4-4v4M7 4h10v5a5 5 0 0 1-10 0V4zM7 6H4a3 3 0 0 0 3 3m10-3h3a3 3 0 0 1-3 3",
};

export default function SectionNav({ leagueId, leagueName, season }: { leagueId: string; leagueName: string | null; season: string | null }) {
  const pathname = usePathname() ?? "";
  const active = sectionForPath(pathname, leagueId);

  return (
    <nav className="border-t border-white/[0.04]">
      <div className="mx-auto flex max-w-6xl items-center gap-1 overflow-x-auto px-4">
        {leagueName && (
          <Link href={`/leagues/${leagueId}`} className="mr-4 hidden shrink-0 items-center gap-2 py-2.5 text-sm sm:flex">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-gradient-to-br from-emerald-400/25 to-cyan-400/25 text-[11px] font-bold text-emerald-200">
              {leagueName.slice(0, 1).toUpperCase()}
            </span>
            <span className="max-w-[14rem] truncate font-medium text-white/85">{leagueName}</span>
            {season && <span className="text-xs text-white/35">{season}</span>}
          </Link>
        )}
        {LEAGUE_SECTIONS.map((section) => {
          const isActive = section.key === active;
          return (
            <Link
              key={section.key}
              href={`/leagues/${leagueId}${section.path}`}
              aria-current={isActive ? "page" : undefined}
              className={`relative flex shrink-0 items-center gap-2 px-3 py-2.5 text-sm font-medium transition ${
                isActive ? "text-white" : "text-white/50 hover:text-white"
              }`}
            >
              <svg viewBox="0 0 24 24" className={`h-4 w-4 ${isActive ? "text-emerald-300" : ""}`} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
                <path d={ICONS[section.key]} />
              </svg>
              {section.label}
              {isActive && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-gradient-to-r from-emerald-400 to-cyan-400" />}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
