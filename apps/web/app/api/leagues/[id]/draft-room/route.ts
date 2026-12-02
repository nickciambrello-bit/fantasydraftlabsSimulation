import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { fetchSavedRules } from "@/lib/leagueRules";
import { buildDraftRoomSetup, type DraftRoomSetup, type RankingEntry } from "@/lib/draftSetup";

export type { DraftRoomSetup };

export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request, { params }: { params: { id: string } }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const { data: league } = await supabase
    .from("leagues")
    .select("id, name, sleeper_league_id, sleeper_username")
    .eq("id", params.id)
    .eq("user_id", user.id)
    .single();
  if (!league) return NextResponse.json({ error: "League not found." }, { status: 404 });

  try {
    const { data: savedKeepers } = await supabase
      .from("keepers")
      .select("sleeper_user_id, manager_name, player_name, round")
      .eq("league_id", league.id);

    // Optional: the user's uploaded rankings set the order players come off the board.
    let rankings: { name: string; entries: RankingEntry[] } | null = null;
    const rankingId = new URL(request.url).searchParams.get("rankings");
    if (rankingId) {
      const { data: source } = await supabase.from("ranking_sources").select("id, name").eq("id", rankingId).eq("user_id", user.id).single();
      if (source) {
        const { data: entries } = await supabase
          .from("ranking_entries")
          .select("rank, adp, player_name_clean, position, team, sleeper_player_id")
          .eq("ranking_source_id", source.id)
          .limit(1000);
        if (entries?.length) rankings = { name: source.name, entries };
      }
    }

    const setup = await buildDraftRoomSetup({
      sleeperLeagueId: league.sleeper_league_id,
      seed: `${league.id}|draft-room`,
      leagueName: league.name,
      sleeperUsername: league.sleeper_username,
      savedKeepers,
      rankings,
      rules: await fetchSavedRules(supabase, league.id),
    });
    return NextResponse.json(setup);
  } catch (err: any) {
    return NextResponse.json({ error: err?.message ?? "Could not load the league from Sleeper." }, { status: 500 });
  }
}
