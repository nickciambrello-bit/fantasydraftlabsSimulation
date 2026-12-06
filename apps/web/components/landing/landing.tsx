import Link from "next/link";
import { Logo } from "../logo";

const FEATURES = [
  {
    group: "During the season",
    items: [
      { title: "Start / sit", body: "The lineup with the best chance to win this week's matchup, not just the highest projection. Every player shows his over/under line plus boom and dud odds." },
      { title: "Player cards", body: "Tap any name for a fresh write-up on his week (health, matchup, role), his week-by-week points and where he sits on the depth chart." },
      { title: "Waivers + FAAB", body: "Who adds the most to your lineup through the playoffs, who to drop, and what to bid for a 50%, 75% or 90% chance to win the claim." },
      { title: "Trade finder", body: "Deals that help both sides, and how each one moves both teams' playoff and title odds, with picks priced from your league's own trades." },
      { title: "Injury tags", body: "Q, D, O and IR next to every name, plus the NFL practice report, so a Friday DNP never sneaks up on you." },
      { title: "Weekly projections", body: "A blend of Sleeper's, ESPN's and our own model. From 2021 to 2025 it missed by about 1% less, on average, than either site's projections alone." },
    ],
  },
  {
    group: "Playoffs and bragging rights",
    items: [
      { title: "Playoff race + title odds", body: "Live standings, playoff and title odds, paths to the last seed and your league's exact seeding rules." },
      { title: "Playoff plan", body: "Pickups for the playoff weeks, DEF and K streams, handcuffs, and free agents to grab before your likely opponents do." },
      { title: "Trash talk", body: "A card of the week and team roasts built from real scores, ready to share in the group chat. Or have Claude write the video script." },
    ],
  },
  {
    group: "Before the draft",
    items: [
      { title: "Mock draft + draft-night rehearsal", body: "Your league's exact draft: keepers, traded picks, draft order and every manager's habits. Rehearse it, then follow the real one live." },
      { title: "Simulation-built draft plans", body: "Hundreds of full drafts per strategy, turned into a pick-by-pick plan: who to target, who's likely still there, and when to pivot." },
      { title: "Keeper value", body: "Every keeper option for every team, priced against the pick it costs at that team's likely draft slot." },
    ],
  },
];

const STATS = [
  { value: "5,000", label: "simulated seasons behind every odds check" },
  { value: "16,000", label: "real NFL games shaping each projection range" },
  { value: "30x", label: "the rest of the draft replayed for every pick option" },
  { value: "0", label: "spreadsheets. It reads your Sleeper league directly" },
];

const STEPS = [
  { n: "01", title: "Connect Sleeper", body: "Sign in and pick your league. Settings, rosters, schedule, draft history and trades come in automatically." },
  { n: "02", title: "We simulate your league", body: "Projections, real-game variance, your scoring, keepers and draft-order rules, run thousands of times." },
  { n: "03", title: "Decide with the odds", body: "Every pick, start, claim and trade shows what it does to your chances, with the reasons in plain English." },
];

export default function Landing() {
  return (
    <div className="relative overflow-hidden">
      <header className="mx-auto flex h-16 max-w-6xl items-center gap-6 px-4">
        <Logo />
        <nav className="hidden gap-5 text-sm text-fg-subtle sm:flex">
          <a href="#features" className="hover:text-white">
            Features
          </a>
          <a href="#how" className="hover:text-white">
            How it works
          </a>
          <Link href="/expert-rankings" className="hover:text-white">
            Rankings
          </Link>
        </nav>
        <div className="ml-auto flex items-center gap-2">
          <Link href="/login" className="rounded-lg px-3 py-2 text-sm text-fg-muted hover:text-white">
            Sign in
          </Link>
          <Link href="/login?mode=signUp" className="btn-primary">
            Get started
          </Link>
        </div>
      </header>

      <main>
        <section className="mx-auto grid max-w-6xl items-center gap-12 px-4 pb-20 pt-14 lg:grid-cols-[1.05fr_1fr] lg:pt-24">
          <div>
            <span className="inline-flex items-center gap-2 rounded-full border border-accent-400/25 bg-accent-400/[0.07] px-3 py-1 text-xs font-medium text-accent-200">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent-300" />
              Simulation-powered fantasy football
            </span>
            <h1 className="mt-6 font-display text-4xl font-semibold leading-[1.05] tracking-tight sm:text-6xl">
              Play your season <span className="text-gradient">before it happens.</span>
            </h1>
            <p className="mt-6 max-w-xl text-lg leading-relaxed text-fg-muted">
              Fantasy Draft Labs connects to your Sleeper league and simulates your real rules, rosters and schedule thousands of times, so every
              pick, start, waiver claim and trade comes with the odds behind it.
            </p>
            <div className="mt-8 flex flex-wrap gap-3">
              <Link href="/login?mode=signUp" className="btn-primary px-6 py-3 text-base">
                Start free with Sleeper
              </Link>
              <a href="#features" className="btn-secondary px-6 py-3 text-base">
                See what it does
              </a>
            </div>
            <p className="mt-4 text-xs text-fg-subtle">
              Works with any Sleeper league: redraft, keeper, snake, FAAB. Or{" "}
              <Link href="/expert-rankings" className="underline hover:text-fg-muted">
                browse our free rankings
              </Link>{" "}
              first, no sign-in.
            </p>
          </div>
          <HeroPreview />
        </section>

        <section className="border-y border-white/[0.06] bg-white/[0.015]">
          <div className="mx-auto grid max-w-6xl grid-cols-2 gap-6 px-4 py-10 lg:grid-cols-4">
            {STATS.map((s) => (
              <div key={s.label}>
                <p className="font-display text-3xl font-semibold text-gradient">{s.value}</p>
                <p className="mt-1 text-sm text-fg-subtle">{s.label}</p>
              </div>
            ))}
          </div>
        </section>

        <section id="features" className="mx-auto max-w-6xl px-4 py-24">
          <p className="eyebrow">Features</p>
          <h2 className="mt-3 max-w-2xl font-display text-3xl font-semibold tracking-tight sm:text-4xl">One app for the whole year, from keeper deadline to championship week.</h2>
          <div className="mt-12 space-y-12">
            {FEATURES.map((g) => (
              <div key={g.group}>
                <p className="mb-4 text-sm font-medium text-fg-subtle">{g.group}</p>
                <div className="grid gap-4 md:grid-cols-3">
                  {g.items.map((f) => (
                    <div key={f.title} className="rounded-xl border border-white/10 bg-white/5 p-6">
                      <span className="mb-4 block h-1 w-10 rounded-full bg-gradient-to-r from-accent-400 to-brand2-400" />
                      <h3 className="font-display text-lg font-semibold">{f.title}</h3>
                      <p className="mt-2 text-sm leading-relaxed text-fg-subtle">{f.body}</p>
                    </div>
                  ))}
                </div>
              </div>
            ))}
          </div>
        </section>

        <section id="how" className="mx-auto max-w-6xl px-4 pb-24">
          <p className="eyebrow">How it works</p>
          <h2 className="mt-3 font-display text-3xl font-semibold tracking-tight sm:text-4xl">Three steps. No spreadsheets.</h2>
          <div className="mt-10 grid gap-4 md:grid-cols-3">
            {STEPS.map((s) => (
              <div key={s.n} className="rounded-xl border border-white/10 bg-white/5 p-6">
                <p className="font-display text-sm font-semibold text-gradient">{s.n}</p>
                <h3 className="mt-3 font-display text-xl font-semibold">{s.title}</h3>
                <p className="mt-2 text-sm leading-relaxed text-fg-subtle">{s.body}</p>
              </div>
            ))}
          </div>
        </section>

        <section className="mx-auto max-w-6xl px-4 pb-24">
          <div className="relative overflow-hidden rounded-2xl border border-accent-400/25 bg-gradient-to-br from-accent-400/[0.12] via-brand2-400/[0.06] to-transparent px-8 py-14 text-center">
            <h2 className="font-display text-3xl font-semibold tracking-tight sm:text-4xl">Your league, simulated.</h2>
            <p className="mx-auto mt-3 max-w-lg text-fg-muted">Connect Sleeper in under a minute and see your odds before your next pick, start or claim.</p>
            <Link href="/login?mode=signUp" className="btn-primary mt-8 px-6 py-3 text-base">
              Get started
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-white/[0.06]">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-4 py-8 text-xs text-fg-subtle">
          <Logo />
          <p>Not affiliated with Sleeper or the NFL. Projections and odds are estimates.</p>
        </div>
      </footer>
    </div>
  );
}

// A static, illustrative product card for the hero (example numbers).
function HeroPreview() {
  const odds = [
    { team: "Your team", pct: 78, you: true },
    { team: "Rival A", pct: 64 },
    { team: "Rival B", pct: 41 },
    { team: "Rival C", pct: 23 },
  ];
  return (
    <div className="relative">
      <div className="absolute -inset-6 rounded-[2rem] bg-gradient-to-br from-accent-400/20 via-brand2-400/10 to-transparent blur-2xl" />
      <div className="relative rounded-2xl border border-white/10 bg-[#0a0f18]/90 p-5 shadow-2xl backdrop-blur">
        <div className="flex items-center justify-between">
          <p className="eyebrow">Pick recommendation · 3.07</p>
          <span className="rounded-full bg-white/[0.06] px-2 py-0.5 text-[10px] text-fg-subtle">Example</span>
        </div>
        <p className="mt-2 font-display text-xl font-semibold">Take the WR2 on the board</p>
        <ul className="mt-3 space-y-1.5 text-sm text-fg-muted">
          <li>
            <b className="text-fg">Best finished roster:</b> +2.4 pts/wk over the next option
          </li>
          <li>
            <b className="text-fg">Why now:</b> only 18% chance he&apos;s there at 4.06
          </li>
        </ul>
        <div className="mt-5 grid grid-cols-3 gap-2 text-center">
          {[
            ["Win this week", "61%"],
            ["FAAB to win 75%", "$14"],
            ["Title odds", "17%"],
          ].map(([k, v]) => (
            <div key={k} className="rounded-lg border border-white/[0.07] bg-white/[0.03] px-2 py-3">
              <p className="font-display text-lg font-semibold text-gradient">{v}</p>
              <p className="mt-0.5 text-[10px] uppercase tracking-wider text-fg-subtle">{k}</p>
            </div>
          ))}
        </div>
        <p className="mt-5 text-[11px] font-semibold uppercase tracking-wider text-fg-subtle">Playoff odds</p>
        <div className="mt-2 space-y-2">
          {odds.map((o) => (
            <div key={o.team} className="flex items-center gap-3 text-xs">
              <span className={`w-20 ${o.you ? "text-accent-200" : "text-fg-subtle"}`}>{o.team}</span>
              <span className="h-2 flex-1 overflow-hidden rounded-full bg-white/[0.06]">
                <span className={`block h-full rounded-full ${o.you ? "bg-gradient-to-r from-accent-400 to-brand2-400" : "bg-white/25"}`} style={{ width: `${o.pct}%` }} />
              </span>
              <span className="w-9 text-right tabular-nums text-fg-muted">{o.pct}%</span>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
