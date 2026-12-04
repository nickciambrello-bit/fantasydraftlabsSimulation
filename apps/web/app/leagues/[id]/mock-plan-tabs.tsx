import Link from "next/link";

// The views inside Draft > Mock & plan.
const VIEWS = [
  { key: "plan", label: "Draft plan", path: "/simulate" },
  { key: "slots", label: "Pick your slot", path: "/draft-slots" },
  { key: "mock", label: "Mock draft", path: "/mock-draft" },
  { key: "saved", label: "Saved plans", path: "/draft-plans" },
] as const;

export default function MockPlanTabs({ leagueId, active }: { leagueId: string; active: (typeof VIEWS)[number]["key"] }) {
  return (
    <div className="mb-6 inline-flex rounded-lg border border-white/10 bg-black/20 p-1 text-sm">
      {VIEWS.map((v) => (
        <Link
          key={v.key}
          href={`/leagues/${leagueId}${v.path}`}
          aria-current={v.key === active ? "page" : undefined}
          className={`rounded-md px-3 py-1.5 font-medium transition ${v.key === active ? "bg-white/10 text-white" : "text-white/50 hover:text-white"}`}
        >
          {v.label}
        </Link>
      ))}
    </div>
  );
}
