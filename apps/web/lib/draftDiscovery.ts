// Finds the Sleeper drafts Draft day can follow for a league: this season's
// and, once the league renews for next season (Sleeper gives it a new league
// id), next season's. Newest first.

import { fetchSleeperDraftDetail, fetchSleeperDrafts } from "./sleeper";
import type { LiveDraft, LivePick, LiveTradedPick } from "./liveDraft";

export type DraftChoice = { draftId: string; leagueId: string; season: string; status: string; label: string };
export type DraftDiscovery = { leagueIds: string[]; drafts: DraftChoice[] };

export async function discoverDrafts(sleeperLeagueId: string, sleeperUsername: string | null | undefined): Promise<DraftDiscovery> {
  const leagueIds = [sleeperLeagueId];
  try {
    const base = await fetch(`https://api.sleeper.app/v1/league/${sleeperLeagueId}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null));
    if (base?.season && sleeperUsername) {
      const u = await fetch(`https://api.sleeper.app/v1/user/${encodeURIComponent(sleeperUsername)}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null));
      if (u?.user_id) {
        const next = await fetch(`https://api.sleeper.app/v1/user/${u.user_id}/leagues/nfl/${Number(base.season) + 1}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : []));
        for (const l of next ?? []) if (l.previous_league_id === sleeperLeagueId) leagueIds.unshift(l.league_id);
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
  return { leagueIds, drafts };
}

/** The live or upcoming draft if there is one, else the latest finished one. */
export function pickDraft(d: DraftDiscovery): DraftChoice | null {
  return d.drafts.find((x) => x.status === "drafting" || x.status === "paused") ?? d.drafts.find((x) => x.status === "pre_draft") ?? d.drafts[0] ?? null;
}

/** A draft, its picks and its traded picks, straight from Sleeper. */
export async function fetchDraftFeed(draftId: string): Promise<{ draft: LiveDraft; picks: LivePick[]; tradedPicks: LiveTradedPick[] } | null> {
  const get = (path: string) => fetch(`https://api.sleeper.app/v1/draft/${draftId}${path}`, { cache: "no-store" }).then((r) => (r.ok ? r.json() : null));
  const [draft, picks, tradedPicks] = await Promise.all([get(""), get("/picks"), get("/traded_picks")]);
  if (!draft) return null;
  return { draft, picks: picks ?? [], tradedPicks: tradedPicks ?? [] };
}
