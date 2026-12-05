// ESPN's weekly projections as a third source for this week's numbers.
//
// Benchmark (docs/backtests/beat-the-sites.md, research/benchmark/weekly_benchmark.py):
// Sleeper + ours + ESPN missed by 6.209 points per player-week on 2021-2025
// (each season fitted on the others) vs 6.232 for Sleeper + ours, and 6.248 vs
// 6.267 on 2026 weeks 1-13, which nothing was fitted on. Weights live in
// packages/engine/data/weekly-blend.json (espn_weights).
//
// Source: ESPN's public fantasy feed (no sign-in). One request per season gets
// every week's projection for the ~450 most-rostered skill players (about 3 MB
// compressed); it is kept in memory for an hour per server instance. If ESPN
// fails, the app quietly uses Sleeper + ours as before.

import { fetchEspnToSleeperIds, nameKey } from "./players";

const URL = (season: number) =>
  `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${season}/segments/0/leaguedefaults/3?view=kona_player_info`;
const FILTER = JSON.stringify({
  players: {
    limit: 450,
    sortPercOwned: { sortPriority: 1, sortAsc: false },
    filterSlotIds: { value: [0, 2, 4, 6] },
    filterStatsForSourceIds: { value: [1] },
    filterStatsForSplitTypeIds: { value: [1] },
  },
});
const POS: Record<number, string> = { 1: "QB", 2: "RB", 3: "WR", 4: "TE" };
/** ESPN stat id -> Sleeper stat key (so league scoring applies the same way as to Sleeper's projections). */
export const ESPN_TO_SLEEPER: Record<string, string> = {
  "0": "pass_att",
  "1": "pass_cmp",
  "3": "pass_yd",
  "4": "pass_td",
  "20": "pass_int",
  "19": "pass_2pt",
  "23": "rush_att",
  "24": "rush_yd",
  "25": "rush_td",
  "26": "rush_2pt",
  "58": "rec_tgt",
  "53": "rec",
  "42": "rec_yd",
  "43": "rec_td",
  "44": "rec_2pt",
  "72": "fum_lost",
};

type RawStat = { seasonId: number; scoringPeriodId: number; statSourceId: number; statSplitTypeId: number; stats?: Record<string, number | undefined> };
type RawPlayer = { player?: { id: number; fullName?: string; defaultPositionId?: number; stats?: RawStat[] } };

export type EspnWeekLine = { espnId: string; name: string; position: string; stats: Record<string, number> };

/** ESPN's stat line in Sleeper's keys, plus half-PPR / standard totals for leagues without scoring settings. */
export function espnStatsToSleeper(raw: Record<string, number | undefined>): Record<string, number> {
  const out: Record<string, number> = {};
  for (const [id, key] of Object.entries(ESPN_TO_SLEEPER)) {
    const v = Number(raw[id] ?? 0);
    if (v) out[key] = Math.round(v * 1000) / 1000;
  }
  const g = (k: string) => out[k] ?? 0;
  const std =
    0.04 * g("pass_yd") + 4 * g("pass_td") - 2 * g("pass_int") + 0.1 * g("rush_yd") + 6 * g("rush_td") + 0.1 * g("rec_yd") + 6 * g("rec_td") - 2 * g("fum_lost") +
    2 * (g("pass_2pt") + g("rush_2pt") + g("rec_2pt"));
  out.pts_std = Math.round(std * 100) / 100;
  out.pts_half_ppr = Math.round((std + 0.5 * g("rec")) * 100) / 100;
  out.pts_ppr = Math.round((std + g("rec")) * 100) / 100;
  return out;
}

/** Every week's ESPN projection in a season: week -> list of players. */
export function parseEspnWeeks(json: { players?: RawPlayer[] }, season: number): Map<number, EspnWeekLine[]> {
  const out = new Map<number, EspnWeekLine[]>();
  for (const row of json.players ?? []) {
    const p = row.player;
    const position = p && POS[p.defaultPositionId ?? 0];
    if (!p || !position) continue;
    for (const s of p.stats ?? []) {
      if (s.seasonId !== season || s.statSourceId !== 1 || s.statSplitTypeId !== 1 || !(s.scoringPeriodId > 0) || !s.stats) continue;
      const stats = espnStatsToSleeper(s.stats);
      if (!(stats.pts_half_ppr > 0)) continue;
      const list = out.get(s.scoringPeriodId) ?? [];
      list.push({ espnId: String(p.id), name: p.fullName ?? String(p.id), position, stats });
      out.set(s.scoringPeriodId, list);
    }
  }
  return out;
}

const cache = new Map<number, { at: number; weeks: Promise<Map<number, EspnWeekLine[]>> }>();

async function espnWeeks(season: number): Promise<Map<number, EspnWeekLine[]>> {
  const hit = cache.get(season);
  if (hit && Date.now() - hit.at < 3600e3) return hit.weeks;
  const weeks = (async () => {
    const res = await fetch(URL(season), { headers: { "X-Fantasy-Filter": FILTER }, cache: "no-store" });
    if (!res.ok) throw new Error(`ESPN answered ${res.status}`);
    return parseEspnWeeks(await res.json(), season);
  })();
  cache.set(season, { at: Date.now(), weeks });
  weeks.catch(() => cache.delete(season));
  return weeks;
}

/** ESPN's projection for one week as Sleeper player id -> stat line (Sleeper keys). Empty if ESPN can't be reached. */
export async function fetchEspnWeek(season: number, week: number): Promise<Map<string, Record<string, number>>> {
  try {
    const [weeks, ids] = await Promise.all([espnWeeks(season), fetchEspnToSleeperIds()]);
    return matchToSleeper(weeks.get(week) ?? [], ids);
  } catch {
    return new Map();
  }
}

export function matchToSleeper(lines: EspnWeekLine[], ids: { byEspnId: Map<string, string>; byName?: Map<string, string> }): Map<string, Record<string, number>> {
  const out = new Map<string, Record<string, number>>();
  for (const l of lines) {
    const pid = ids.byEspnId.get(l.espnId) ?? ids.byName?.get(nameKey(l.name, l.position));
    if (pid && !out.has(pid)) out.set(pid, l.stats);
  }
  return out;
}
