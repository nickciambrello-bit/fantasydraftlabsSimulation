// The players you starred on the Breakout shortlist, kept in this browser
// (no account setup needed). Draft day reads the same key to mark them.

export type BreakoutTargets = Record<string, { name: string; position: string; note: string }>;

const key = (leagueId: string, season: number) => `fdl-breakout-targets:${leagueId}:${season}`;

export function readTargets(leagueId: string, season: number): BreakoutTargets {
  try {
    const raw = localStorage.getItem(key(leagueId, season));
    return raw ? (JSON.parse(raw) as BreakoutTargets) : {};
  } catch {
    return {};
  }
}

export function writeTargets(leagueId: string, season: number, targets: BreakoutTargets) {
  try {
    localStorage.setItem(key(leagueId, season), JSON.stringify(targets));
  } catch {
    // storage full or blocked: targets just won't persist
  }
}

/** The season whose draft is next: this year until the season starts (September), then next year. */
export function upcomingDraftSeason(now: Date = new Date()): number {
  return now.getUTCMonth() >= 8 ? now.getUTCFullYear() + 1 : now.getUTCFullYear();
}
