import Link from "next/link";

// Small link to the Track record page, shown on every Season tool instead of
// giving the track record its own tab.
export default function AccuracyLink({ leagueId }: { leagueId: string }) {
  return (
    <div className="flex justify-end">
      <Link href={`/leagues/${leagueId}/season/track-record`} className="text-xs text-white/40 hover:text-white/70 hover:underline">
        How accurate is this?
      </Link>
    </div>
  );
}
