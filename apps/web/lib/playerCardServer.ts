// Server side of the player pop-up (lib/playerCard.ts): fetches what the card
// shows and puts it together. Used by the API route and by the weekly
// write-up script (scripts/write-player-notes.ts).

import { sourceDisagreement, weekBettingLine, weekBoomThresholds, weekRange } from "@fantasy-labs/engine";
import { withLiveStatus, type InjuryInfo } from "./injuries";
import { fetchInjuryReport, fetchPlayerProfile } from "./players";
import { gameRows, isStoredWriteups, pickWriteup, writeupFacts, type PlayerCardData, type SleeperWeekEntry, type StoredWriteups, type WriteupFacts } from "./playerCard";
import { fetchWeekProjections, ourWeekPointsFor, projectedPoints, sleeperProjectedPoints, WILL_NOT_PLAY, type WeekProjection } from "./sleeperSeason";
import { signalOrNoise } from "./signalNoise";
import storedWriteups from "@/data/player-writeups.json";

/** Sleeper's stat lines for one player, week by week (cached for an hour). */
export async function fetchPlayerWeeks(id: string, season: number): Promise<Record<string, SleeperWeekEntry>> {
  const res = await fetch(`https://api.sleeper.com/stats/nfl/player/${encodeURIComponent(id)}?season_type=regular&season=${season}&grouping=week`, {
    next: { revalidate: 3600 },
  });
  if (!res.ok) return {};
  const data = await res.json();
  return data && typeof data === "object" ? data : {};
}

/** Sleeper's stored weekly projections for one player (week 1 = what we expected before the season; cached for a day). */
export async function fetchPlayerProjectionWeeks(id: string, season: number): Promise<Record<string, SleeperWeekEntry>> {
  try {
    const res = await fetch(`https://api.sleeper.com/projections/nfl/player/${encodeURIComponent(id)}?season_type=regular&season=${season}&grouping=week`, {
      next: { revalidate: 86400 },
    });
    if (!res.ok) return {};
    const data = await res.json();
    return data && typeof data === "object" ? data : {};
  } catch {
    return {};
  }
}

// Claude's weekly notes live on a data branch of this (public) repo, so a new
// week's notes go live without a deploy. The scheduled task "Player card notes"
// writes them (scripts/write-player-notes.ts). If GitHub can't be reached, the
// copy bundled with the app is used; if neither is for this week, the card
// shows the automatic summary.
export const PLAYER_NOTES_URL =
  process.env.PLAYER_NOTES_URL ??
  "https://raw.githubusercontent.com/nickciambrello-bit/fantasydraftlabsSimulation/claude/player-notes/apps/web/data/player-writeups.json";

export async function fetchStoredWriteups(): Promise<StoredWriteups | null> {
  try {
    const res = await fetch(PLAYER_NOTES_URL, { next: { revalidate: 1800 } });
    if (res.ok) {
      const data = await res.json();
      if (isStoredWriteups(data)) return data;
    }
  } catch {
    // fall through to the bundled copy
  }
  return isStoredWriteups(storedWriteups) ? storedWriteups : null;
}

// This week's projections for every player (a few MB from Sleeper + ESPN):
// kept for 10 minutes per server so tapping through players stays quick.
const projCache = new Map<string, { at: number; map: Promise<Map<string, WeekProjection>> }>();
export function weekProjectionsCached(season: number, week: number): Promise<Map<string, WeekProjection>> {
  const key = `${season}|${week}`;
  const hit = projCache.get(key);
  if (hit && Date.now() - hit.at < 10 * 60e3) return hit.map;
  const map = fetchWeekProjections(season, week).catch((e) => {
    projCache.delete(key);
    throw e;
  });
  projCache.set(key, { at: Date.now(), map });
  return map;
}

/** League-scored projection as start/sit shows it (Out / IR = 0). */
function weekPoints(p: WeekProjection, scoring: Record<string, number>): number {
  const out = p.injuryStatus !== null && WILL_NOT_PLAY.has(p.injuryStatus);
  return out ? 0 : projectedPoints(p.stats, scoring, p.position, p.ours, p.espnStats);
}

export async function loadPlayerCard(opts: {
  id: string;
  season: number;
  week: number;
  scoring: Record<string, number>;
  injuryReport?: Map<string, InjuryInfo>;
  projections?: Map<string, WeekProjection>;
  /** The note-writing script only needs the facts. */
  skipNotes?: boolean;
}): Promise<{ card: PlayerCardData; facts: WriteupFacts } | null> {
  const { id, season, week, scoring } = opts;
  const [info, raw, projections, report, notes, projWeeks] = await Promise.all([
    fetchPlayerProfile(id),
    fetchPlayerWeeks(id, season),
    opts.projections ?? weekProjectionsCached(season, week).catch(() => new Map<string, WeekProjection>()),
    opts.injuryReport ?? fetchInjuryReport(season).catch(() => new Map<string, InjuryInfo>()),
    opts.skipNotes ? null : fetchStoredWriteups(),
    opts.skipNotes ? {} : fetchPlayerProjectionWeeks(id, season),
  ]);
  if (!info) return null;
  const { profile, depth } = info;
  const games = gameRows(raw, scoring, profile.position, week);
  const proj = projections.get(id);
  const injury = withLiveStatus(report.get(id), proj ? proj.injuryStatus : undefined);

  let thisWeek: PlayerCardData["thisWeek"] = null;
  let factsWeek: Parameters<typeof writeupFacts>[0]["thisWeek"] = null;
  if (proj) {
    const projection = weekPoints(proj, scoring);
    // What a top-12 week (top-6 QB/TE) takes this week, from every projected player's range, as on start/sit.
    const boomAt = weekBoomThresholds([...projections.values()].map((p) => ({ projection: weekPoints(p, scoring), position: p.position })))[proj.position];
    const line = weekBettingLine(projection, proj.position, boomAt);
    const range = weekRange(projection, proj.position);
    const out = projection === 0;
    const split = out || !proj.ours ? null : sourceDisagreement(sleeperProjectedPoints(proj.stats, scoring, proj.position), ourWeekPointsFor(proj.ours, scoring, proj.position), proj.position);
    const overPct = line ? (line.over.startsWith("-") ? 1 - 100 / (100 + Number(line.over.slice(1))) : 100 / (100 + Number(line.over.slice(1)))) : 0;
    thisWeek = {
      opponent: proj.opponent,
      projection: Math.round(projection * 10) / 10,
      outlook:
        line && range
          ? { line: line.line, overPct, boomAt: line.boomAt, boomPct: line.boomPct, dudUnder: line.dudUnder, dudPct: line.dudPct, floor: range.floor, ceiling: range.ceiling }
          : null,
      split: split ? { gap: split.gap, note: split.note } : null,
    };
    factsWeek = {
      opponent: proj.opponent,
      projection,
      floor: range?.floor ?? null,
      ceiling: range?.ceiling ?? null,
      boomPct: line?.boomPct ?? null,
      dudPct: line?.dudPct ?? null,
      oppVsPos: proj.ours?.opp_vs_pos ?? null,
      teamTotal: proj.ours?.team_total ?? null,
      oppTeamTotal: proj.opponent ? [...projections.values()].find((p) => p.team === proj.opponent && p.ours?.team_total != null)?.ours?.team_total ?? null : null,
      modelGap: split?.gap ?? null,
    };
  }

  const facts = writeupFacts({ profile, week, games, raw, depth, injury, thisWeek: factsWeek });
  const played = games.filter((g) => g.played);
  const card: PlayerCardData = {
    ...profile,
    injury,
    week,
    thisWeek,
    games,
    seasonAvg: played.length ? Math.round((played.reduce((a, g) => a + (g.points ?? 0), 0) / played.length) * 10) / 10 : null,
    depth: depth.slice(0, profile.position === "WR" ? 6 : 4).map((d) => ({ id: d.id, name: d.name, order: d.depthOrder, injuryStatus: d.injuryStatus, isThis: d.id === id })),
    writeup: pickWriteup(notes, season, week, id, facts),
    signal: signalOrNoise({ position: profile.position, week, stats: raw, projections: projWeeks, scoring }),
  };
  // Keep him on his own depth chart even when he's further down than the rows shown.
  if (!card.depth.some((d) => d.isThis)) {
    const mine = depth.find((d) => d.id === id);
    if (mine) card.depth.push({ id, name: mine.name, order: mine.depthOrder, injuryStatus: mine.injuryStatus, isThis: true });
  }
  return { card, facts };
}
