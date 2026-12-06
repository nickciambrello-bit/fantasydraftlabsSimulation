// Public rankings page (no sign-in): our own weekly and draft rankings, half-PPR, made only from public NFL stats.
// FantasyPros' accuracy contest asks entrants to publish their rankings; this is that page. Signed-in users see the
// same list on /rankings, next to their imported rankings.
import Link from "next/link";
import type { Metadata } from "next";
import { Logo } from "@/components/logo";
import { OurRankings } from "@/components/our-rankings";
import { parsePos, parseView } from "@/lib/expertRankings";

export const metadata: Metadata = {
  title: "Fantasy Draft Labs rankings: weekly and draft, half-PPR",
  description: "Our own fantasy football rankings, built from public NFL stats with our own model. Updated daily in season.",
};

export const dynamic = "force-dynamic";

export default function ExpertRankingsPage({ searchParams }: { searchParams: { view?: string; pos?: string } }) {
  const view = parseView(searchParams.view);
  const pos = parsePos(searchParams.pos);
  return (
    <main className="mx-auto max-w-3xl px-4 py-10">
      <Link href="/" className="inline-flex items-center gap-2"><Logo /></Link>
      <h1 className="mt-6 text-2xl font-semibold">Fantasy Draft Labs rankings</h1>
      <p className="mt-2 text-sm text-fg-muted">
        Our own rankings, half-PPR. Built only from public NFL stats (nflverse) with our own model: no other site&apos;s
        projections or rankings go into them. Weekly ranks sort by expected points: points if he plays times the chance
        he plays.
      </p>

      <OurRankings view={view} pos={pos} href={(v, p) => `/expert-rankings?view=${v}&pos=${p}`} />

      <p className="mt-8 text-xs text-fg-muted">
        Stats: nflverse (public NFL data). Scoring: half-PPR, 4-point passing TDs.{" "}
        <Link href="/" className="text-accent-400 hover:underline">Fantasy Draft Labs</Link>
      </p>
    </main>
  );
}
