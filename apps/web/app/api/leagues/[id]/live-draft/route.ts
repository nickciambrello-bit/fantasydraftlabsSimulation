import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { fetchSleeperDraftDetail, fetchSleeperDrafts } from "@/lib/sleeper";
import type { LiveDraft } from "@/lib/liveDraft";

export const dynamic = "force-dynamic";

export type DraftChoice = { draftId: string; leagueId: string; season: string; status: string; label: string };
export type DraftDiscovery = { leagueIds: string[]; drafts: DraftChoice[] };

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

  const leagueIds = [league.sleeper_league_id as string];
  try {
    const base = await fetch(`https://api.sleeper.app/v1/league/${league.sleeper_league_id}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null));
    if (base?.season && league.sleeper_username) {
      const u = await fetch(`https://api.sleeper.app/v1/user/${encodeURIComponent(league.sleeper_username)}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null));
      if (u?.user_id) {
        const next = await fetch(`https://api.sleeper.app/v1/user/${u.user_id}/leagues/nfl/${Number(base.season) + 1}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : []));
        for (const l of next ?? []) if (l.previous_league_id === league.sleeper_league_id) leagueIds.unshift(l.league_id);
      }
    }
  } catch {
    // Next season's league isn't there yet.
  }

  const drafts: DraftChoice[] = [];
  for (const leagueId of leagueIds) {
    const list = await fetchSleeperDrafts(leagueId);
    for (const d of list) {
      let detail: LiveDraft | null = null;
      try {
        detail = (await fetchSleeperDraftDetail(d.draft_id)) as unknown as LiveDraft;
      } catch {
        continue;
      }
      const state = detail.status === "complete" ? "finished, replay it" : detail.status === "drafting" ? "live now" : detail.status === "paused" ? "paused" : "not started";
      drafts.push({ draftId: d.draft_id, leagueId, season: detail.season, status: detail.status, label: `${detail.season} draft (${state})` });
    }
  }
  drafts.sort((a, b) => Number(b.season) - Number(a.season));
  return NextResponse.json({ leagueIds, drafts } satisfies DraftDiscovery);
}
