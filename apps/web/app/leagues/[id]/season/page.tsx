import { redirect } from "next/navigation";

// Season is three tabs (Lineup, Waivers, Trades; see lib/leagueNav.ts), so
// the old tool grid is gone and Season opens on the lineup.
export default function SeasonPage({ params }: { params: { id: string } }) {
  redirect(`/leagues/${params.id}/season/start-sit`);
}
