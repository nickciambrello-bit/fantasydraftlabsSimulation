import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { fetchSleeperLeague, deriveScoringType } from "@/lib/sleeper";
import { MAX_RULEBOOK_CHARS } from "@/lib/rulebook";
import { readRulebook, RulebookSetupError } from "@/lib/rulebookAi";

// Reads a pasted rulebook with Claude and returns what it understood.
// Saves nothing: the League rules page shows it for the person to confirm.
export const maxDuration = 120;

export async function POST(request: Request, { params }: { params: { id: string } }) {
  const supabase = createClient();
  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return NextResponse.json({ error: "Not signed in." }, { status: 401 });

  const { data: league } = await supabase.from("leagues").select("id, sleeper_league_id").eq("id", params.id).eq("user_id", user.id).single();
  if (!league) return NextResponse.json({ error: "League not found." }, { status: 404 });

  const body = (await request.json().catch(() => null)) as { text?: unknown } | null;
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (text.length < 20) return NextResponse.json({ error: "Paste your league's rules first." }, { status: 400 });
  if (text.length > MAX_RULEBOOK_CHARS) {
    return NextResponse.json({ error: "That's longer than we can read at once. Paste the keeper, draft order and playoff sections." }, { status: 400 });
  }

  let facts = "unknown";
  try {
    const s = await fetchSleeperLeague(league.sleeper_league_id);
    facts = `${s.total_rosters} teams, ${deriveScoringType(s.scoring_settings)} scoring, ${s.settings?.playoff_teams ?? "?"} playoff teams, Sleeper keeper limit ${s.settings?.max_keepers ?? 0}.`;
  } catch {
    // Reading still works without these.
  }

  try {
    const reading = await readRulebook(text, facts);
    return NextResponse.json({ reading });
  } catch (e) {
    const setup = e instanceof RulebookSetupError;
    return NextResponse.json({ error: (e as Error).message || "Couldn't read the rulebook. Try again." }, { status: setup ? 503 : 502 });
  }
}
