import Link from "next/link";

type Item = { title: string; body: string; href: string | null; isNew?: boolean };

// Everything else in the app, one line each. "New" marks what came after the
// Dec 4 design pass. Accuracy wording follows docs/backtests/beat-the-sites.md:
// weekly only, and always say the blend includes Sleeper's and ESPN's numbers.
export function Toolkit({ leagueId }: { leagueId: string | null }) {
  const l = (path: string) => (leagueId ? `/leagues/${leagueId}${path}` : null);
  const groups: { title: string; items: Item[] }[] = [
    {
      title: "Every week",
      items: [
        { title: "Lineup", body: "The lineup most likely to win, with each player's over/under, boom and dud odds.", href: l("/season/start-sit"), isNew: true },
        { title: "Player cards", body: "Tap any name: this week's write-up, week-by-week points, depth chart.", href: l("/season/start-sit"), isNew: true },
        { title: "Waivers + FAAB", body: "Who adds the most through the playoffs, and what to bid.", href: l("/season/waivers") },
        { title: "Trade finder", body: "Deals that help both teams, priced from your league's real trades.", href: l("/season/trade/finder"), isNew: true },
      ],
    },
    {
      title: "Race and bragging rights",
      items: [
        { title: "Playoff race + title odds", body: "Live seeding, paths to the last spot, and everyone's title chances.", href: l("/playoffs") },
        { title: "Playoff plan", body: "Playoff-week pickups, DEF/K streams, handcuffs, and who to block.", href: l("/season/playoff-plan") },
        { title: "Trash talk", body: "Monte's card of the week and roasts, ready for the group chat.", href: l("/trash-talk"), isNew: true },
      ],
    },
    {
      title: "Anywhere",
      items: [
        { title: "Claude connector", body: "Ask Claude about your league, or have Monte write the trash talk.", href: "/connect-ai" },
        { title: "Our public rankings", body: "Weekly and draft rankings anyone can see, no sign-in.", href: "/expert-rankings", isNew: true },
        { title: "Import rankings", body: "Bring in FantasyPros or Footballguys boards for your drafts.", href: "/rankings" },
        { title: "Draft-night rehearsal", body: "Practice the real draft room before the night, then follow it live.", href: l("/live-draft"), isNew: true },
      ],
    },
  ];

  return (
    <section className="mt-12">
      <h2 className="font-display text-lg font-semibold">Everything else</h2>
      <div className="mt-4 grid gap-6 md:grid-cols-3">
        {groups.map((g) => (
          <div key={g.title}>
            <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">{g.title}</p>
            <ul className="space-y-1">
              {g.items
                .filter((it) => it.href)
                .map((it) => (
                  <li key={it.title}>
                    <Link href={it.href!} className="block rounded-lg px-3 py-2 transition hover:bg-white/[0.05]">
                      <span className="text-sm font-medium text-fg">
                        {it.title}
                        {it.isNew && <span className="ml-2 rounded bg-accent-500/15 px-1.5 py-0.5 text-[10px] font-semibold uppercase tracking-wide text-accent-200">New</span>}
                      </span>
                      <span className="mt-0.5 block text-xs text-fg-subtle">{it.body}</span>
                    </Link>
                  </li>
                ))}
            </ul>
          </div>
        ))}
      </div>

      <p className="mt-8 rounded-xl border border-white/[0.08] bg-white/[0.02] px-4 py-3 text-xs text-fg-subtle">
        <span className="font-medium text-fg-muted">How accurate is this?</span> Weekly projections blend Sleeper&apos;s, ESPN&apos;s and our own model.
        From 2021 to 2025 the blend missed by about 1% less, on average, than Sleeper&apos;s or ESPN&apos;s projections on their own.
        {leagueId && (
          <>
            {" "}
            <Link href={`/leagues/${leagueId}/season/track-record`} className="text-accent-300 hover:underline">
              See our track record
            </Link>
          </>
        )}
      </p>
    </section>
  );
}
