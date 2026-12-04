"use client";

import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname, useSearchParams } from "next/navigation";
import { LEAGUE_SECTIONS, SUB_TABS, sectionForPath, subTabForPath, withStickyParams, type LeagueSectionKey } from "@/lib/leagueNav";

const ICONS: Record<LeagueSectionKey, string> = {
  draft: "M4 6h16M4 12h10M4 18h7",
  season: "M8 7V3m8 4V3M4 11h16M5 5h14a1 1 0 0 1 1 1v13a1 1 0 0 1-1 1H5a1 1 0 0 1-1-1V6a1 1 0 0 1 1-1z",
  playoffs: "M8 21h8m-4-4v4M7 4h10v5a5 5 0 0 1-10 0V4zM7 6H4a3 3 0 0 0 3 3m10-3h3a3 3 0 0 1-3 3",
  banter: "M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12zM9 10h.01M12 10h.01M15 10h.01",
};

// Two rows, both always visible (the header is sticky): the three sections,
// then every tool in the current section. Any tool is at most two clicks
// away from any league page, and one click within a section.
export default function SectionNav({ leagueId, leagueName, season }: { leagueId: string; leagueName: string | null; season: string | null }) {
  const pathname = usePathname() ?? "";
  const searchParams = useSearchParams();
  const active = sectionForPath(pathname, leagueId);
  const subTabs = SUB_TABS[active];
  const activeSub = subTabForPath(pathname, leagueId, active);
  const base = `/leagues/${leagueId}`;
  const params = searchParams ? new URLSearchParams(searchParams.toString()) : null;
  // On a phone the Draft tabs scroll sideways: keep the current one in view.
  const activeTabRef = useRef<HTMLAnchorElement>(null);
  useEffect(() => {
    const el = activeTabRef.current;
    const row = el?.parentElement;
    if (el && row && row.scrollWidth > row.clientWidth) row.scrollLeft = el.offsetLeft - (row.clientWidth - el.offsetWidth) / 2;
  }, [pathname]);

  return (
    <nav aria-label="League" className="border-t border-white/[0.04]">
      <div className="mx-auto flex max-w-6xl items-center gap-1 overflow-x-auto px-4">
        {leagueName && (
          <Link href={base} title={`${leagueName} ${season ?? ""}: league home`} className="mr-2 flex shrink-0 items-center gap-2 py-2.5 text-sm sm:mr-4">
            <span className="flex h-6 w-6 items-center justify-center rounded-md bg-gradient-to-br from-accent-400/25 to-brand2-400/25 text-[11px] font-bold text-accent-200">
              {leagueName.slice(0, 1).toUpperCase()}
            </span>
            <span className="hidden max-w-[14rem] truncate font-medium text-fg sm:inline">{leagueName}</span>
            {season && <span className="hidden text-xs text-fg-subtle sm:inline">{season}</span>}
          </Link>
        )}
        {LEAGUE_SECTIONS.map((section) => {
          const isActive = section.key === active;
          return (
            <Link
              key={section.key}
              href={`${base}${section.path}`}
              aria-current={isActive ? "page" : undefined}
              className={`relative flex shrink-0 items-center gap-2 px-2 py-2.5 text-sm font-medium transition sm:px-3 ${
                isActive ? "text-white" : "text-fg-subtle hover:text-white"
              }`}
            >
              <svg viewBox="0 0 24 24" className={`hidden h-4 w-4 sm:block ${isActive ? "text-accent-300" : ""}`} fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                <path d={ICONS[section.key]} />
              </svg>
              {section.label}
              {isActive && <span className="absolute inset-x-2 -bottom-px h-0.5 rounded-full bg-gradient-to-r from-accent-400 to-brand2-400" />}
            </Link>
          );
        })}
      </div>
      {subTabs.length > 0 && (
        <div className="border-t border-white/[0.04] bg-black/20">
          {/* Fades at the right edge when more tabs are off screen (phones). */}
          <div className="relative mx-auto flex max-w-6xl items-center gap-1 overflow-x-auto px-4 py-1.5 [mask-image:linear-gradient(90deg,black_88%,transparent)] sm:[mask-image:none]">
            {subTabs.map((tab, i) => (
              <Link
                key={tab.label}
                ref={i === activeSub ? activeTabRef : undefined}
                href={withStickyParams(`${base}${tab.path}`, active, params)}
                aria-current={i === activeSub ? "page" : undefined}
                className={`shrink-0 rounded-full px-3 py-1 text-[13px] font-medium transition ${
                  i === activeSub ? "bg-accent-500/15 text-accent-200" : "text-fg-subtle hover:bg-white/5 hover:text-white"
                }`}
              >
                {tab.label}
              </Link>
            ))}
          </div>
        </div>
      )}
    </nav>
  );
}
