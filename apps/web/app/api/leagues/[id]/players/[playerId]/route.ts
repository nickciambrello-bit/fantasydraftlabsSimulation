import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { fetchSleeperLeague } from "@/lib/sleeper";
import { currentWeek, fetchNflState } from "@/lib/sleeperSeason";
import { loadPlayerCard } from "@/lib/playerCardServer";

export const dynamic = "force-dynamic";
export const maxDuration = 30;

// The player pop-up (components/player-card.tsx): write-up, week-by-week points
// in this league's scoring, and the depth chart. ?week= picks the week (default: this week).
export async function GET(request: Request, { params }: { params: { id: string; playerId: string } }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const { data: league } = await supabase.from("leagues").select("id, sleeper_league_id").eq("id", params.id).eq("user_id", user.id).single();
  if (!league) return NextResponse.json({ error: "League not found." }, { status: 404 });

  try {
    const [state, sleeperLeague] = await Promise.all([
      fetchNflState(),
      league.sleeper_league_id ? fetchSleeperLeague(league.sleeper_league_id).catch(() => null) : Promise.resolve(null),
    ]);
    const asked = Number(new URL(request.url).searchParams.get("week"));
    const week = asked >= 1 && asked <= 18 ? asked : currentWeek(state);
    const result = await loadPlayerCard({ id: params.playerId, season: Number(state.season), week, scoring: sleeperLeague?.scoring_settings ?? {} });
    if (!result) return NextResponse.json({ error: "Player not found." }, { status: 404 });
    return NextResponse.json(result.card);
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : "Could not load this player." }, { status: 502 });
  }
}
