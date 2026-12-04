import Link from "next/link";

// The three trade tools, one row of links under the page title.
export default function TradeNav({ leagueId, team, active }: { leagueId: string; team?: number | string | null; active: "calculator" | "finder" | "history" }) {
  const q = team ? `?team=${team}` : "";
  const items = [
    { key: "calculator", label: "Calculator", href: `/leagues/${leagueId}/season/trade${q}` },
    { key: "finder", label: "Find trades", href: `/leagues/${leagueId}/season/trade/finder${q}` },
    { key: "history", label: "League trade history", href: `/leagues/${leagueId}/season/trade/history${q}` },
  ];
  return (
    <nav className="mb-5 mt-2 flex flex-wrap gap-2 text-sm" aria-label="Trade tools">
      {items.map((i) => (
        <Link
          key={i.key}
          href={i.href}
          className={`rounded-md px-3 py-1.5 ${i.key === active ? "bg-accent-500/20 text-accent-200" : "bg-white/5 text-fg-muted hover:text-fg"}`}
        >
          {i.label}
        </Link>
      ))}
    </nav>
  );
}
