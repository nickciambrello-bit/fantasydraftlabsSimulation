import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { discoverDrafts, type DraftChoice, type DraftDiscovery } from "@/lib/draftDiscovery";

export const dynamic = "force-dynamic";

export type { DraftChoice, DraftDiscovery };

/**
 * The Sleeper drafts Draft day can follow for this league: this season's and,
 * once the league renews for next season (Sleeper gives it a new league id),
 * next season's. Newest first.
 */
export async function GET(_request: Request, { params }: { params: { id: string } }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });
  const { data: league } = await supabase
    .from("leagues")
    .select("id, sleeper_league_id, sleeper_username")
    .eq("id", params.id)
    .eq("user_id", user.id)
    .single();
  if (!league) return NextResponse.json({ error: "League not found." }, { status: 404 });

  const { leagueIds, drafts } = await discoverDrafts(league.sleeper_league_id, league.sleeper_username);
  return NextResponse.json({ leagueIds, drafts } satisfies DraftDiscovery);
}
