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

export default function SectionNav({ leagueId }: { leagueId: string }) {
  const pathname = usePathname() ?? "";
  const active = sectionForPath(pathname, leagueId);

  return (
    <nav className="sticky top-0 z-10 border-b border-white/10 bg-black/60 backdrop-blur">
      <div className="mx-auto flex max-w-5xl items-center gap-1 px-4">
        <Link href="/dashboard" className="mr-3 py-3 text-sm text-white/50 hover:text-white">
          Leagues
        </Link>
        {LEAGUE_SECTIONS.map((section) => {
          const isActive = section.key === active;
          return (
            <Link
              key={section.key}
              href={`/leagues/${leagueId}${section.path}`}
              aria-current={isActive ? "page" : undefined}
              className={`border-b-2 px-3 py-3 text-sm font-medium ${
                isActive
                  ? "border-emerald-400 text-white"
                  : "border-transparent text-white/60 hover:text-white"
              }`}
            >
              {section.label}
            </Link>
          );
        })}
      </div>
    </nav>
  );
}
