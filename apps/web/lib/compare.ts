// Compare players side by side: any mix of your roster, free agents and other
// teams' players, across the stats that decide "this guy or that guy".
//
// Everything here restates data the app already has; nothing changes a
// projection, a ranking or a recommendation:
// - results: Sleeper's weekly stat lines for every player (the same feed the
//   ledger grades with), scored in the league's own settings (statPoints);
// - team shares: a player's targets / carries / air yards over his team's
//   totals in the games he played, summed from the same weekly lines;
// - this week and the rest of the season: the same blended weekly projection
//   and floor / ceiling as Lineup and Waivers;
// - matchups: points each defense has allowed to a position this season
//   against the league average, from the same weekly lines.
// Pure functions only, so they're tested (test/compare.test.ts) and shared by
// the page (app/leagues/[id]/season/compare) and Claude's compare_players tool.

import type { InjuryInfo } from "./injuries";
import { statPoints } from "./sleeperSeason";

/** One player's line in one week, from Sleeper's all-players weekly stats. */
export type WeekLine = { team: string | null; opponent: string | null; position: string; stats: Record<string, number> };

export const WINDOWS = ["season", "last5", "last3"] as const;
export type CompareWindow = (typeof WINDOWS)[number];
export const WINDOW_LABEL: Record<CompareWindow, string> = { season: "Season", last5: "Last 5 games", last3: "Last 3 games" };

/** Sums over the games a player played in a window. Shares are his total over his team's total in those same games. */
export type WindowStats = {
  games: number;
  points: number;
  best: number | null;
  /** Games he finished top 12 at his position (Sleeper's half-PPR weekly rank). */
  top12: number;
  snaps: number;
  teamSnaps: number;
  targets: number;
  teamTargets: number;
  carries: number;
  teamCarries: number;
  airYards: number;
  teamAirYards: number;
  receptions: number;
  recYd: number;
  rushYd: number;
  passYd: number;
  passAtt: number;
  passTd: number;
  passInt: number;
  rushTd: number;
  recTd: number;
  rzTouches: number;
};

export type CompareGame = { week: number; opp: string | null; played: boolean; points: number | null; snapPct: number | null };

export type ComparePlayer = {
  id: string;
  name: string;
  position: string;
  team: string | null;
  age: number | null;
  injury: InjuryInfo | null;
  /** Who has him in this league. */
  owner: { label: string; rosterId: number | null; mine: boolean };
  windows: Record<CompareWindow, WindowStats>;
  games: CompareGame[];
  thisWeek: { week: number; opponent: string | null; projection: number; floor: number | null; ceiling: number | null } | null;
  /** This week through the last playoff week (capped), with the matchup: +0.15 = the defense allows 15% more than average to his position. */
  ros: { week: number; opponent: string | null; projection: number; matchup: number | null }[];
};

const r1 = (x: number) => Math.round(x * 10) / 10;

/** Team totals per game, keyed `${team}|${week}`: targets, carries and air yards. */
export type TeamTotals = Map<string, { targets: number; carries: number; airYards: number }>;

export function teamTotals(weeks: Map<number, Map<string, WeekLine>>): TeamTotals {
  const out: TeamTotals = new Map();
  for (const [week, lines] of weeks) {
    for (const l of lines.values()) {
      if (!l.team || l.position === "DEF" || l.position === "K") continue;
      const key = `${l.team}|${week}`;
      const t = out.get(key) ?? { targets: 0, carries: 0, airYards: 0 };
      t.targets += l.stats.rec_tgt ?? 0;
      t.carries += l.stats.rush_att ?? 0;
      t.airYards += l.stats.rec_air_yd ?? 0;
      out.set(key, t);
    }
  }
  return out;
}

/**
 * How many more (or fewer) points each defense allows to each position than
 * the average defense, per game: { KC: { WR: 0.12, ... } }. Uses Sleeper's
 * half-PPR points so every league gets the same matchup read.
 */
export function defenseVsPosition(weeks: Map<number, Map<string, WeekLine>>): Map<string, Record<string, number>> {
  // points allowed by defense + position, and in how many games
  const sum = new Map<string, { pts: number; games: Set<number> }>();
  for (const [week, lines] of weeks) {
    for (const l of lines.values()) {
      if (!l.opponent || !["QB", "RB", "WR", "TE", "K"].includes(l.position) || !(l.stats.gp ?? 0)) continue;
      const key = `${l.opponent}|${l.position}`;
      const s = sum.get(key) ?? { pts: 0, games: new Set<number>() };
      s.pts += l.stats.pts_half_ppr ?? 0;
      s.games.add(week);
      sum.set(key, s);
    }
  }
  const perGame = new Map<string, number>();
  const byPos = new Map<string, number[]>();
  for (const [key, s] of sum) {
    const v = s.pts / s.games.size;
    perGame.set(key, v);
    const pos = key.split("|")[1];
    byPos.set(pos, [...(byPos.get(pos) ?? []), v]);
  }
  const avg = new Map([...byPos].map(([pos, vs]) => [pos, vs.reduce((a, b) => a + b, 0) / vs.length]));
  const out = new Map<string, Record<string, number>>();
  for (const [key, v] of perGame) {
    const [team, pos] = key.split("|");
    const a = avg.get(pos) ?? 0;
    if (!a) continue;
    out.set(team, { ...(out.get(team) ?? {}), [pos]: Math.round((v / a - 1) * 100) / 100 });
  }
  return out;
}

const empty = (): WindowStats => ({
  games: 0, points: 0, best: null, top12: 0, snaps: 0, teamSnaps: 0, targets: 0, teamTargets: 0, carries: 0, teamCarries: 0,
  airYards: 0, teamAirYards: 0, receptions: 0, recYd: 0, rushYd: 0, passYd: 0, passAtt: 0, passTd: 0, passInt: 0, rushTd: 0, recTd: 0, rzTouches: 0,
});

/**
 * A player's games this season (weeks before `beforeWeek`) and his stats over
 * the season, last 5 and last 3 games he played, in the league's scoring.
 */
export function playerSeason(
  id: string,
  position: string,
  weeks: Map<number, Map<string, WeekLine>>,
  totals: TeamTotals,
  scoring: Record<string, number> | null | undefined,
  beforeWeek: number
): { games: CompareGame[]; windows: Record<CompareWindow, WindowStats> } {
  const games: CompareGame[] = [];
  const played: { week: number; line: WeekLine; points: number }[] = [];
  for (let w = 1; w < beforeWeek; w++) {
    const line = weeks.get(w)?.get(id) ?? null;
    const s = line?.stats;
    const on = !!s && (s.gp ?? 0) > 0;
    const points = on ? r1(statPoints(s!, scoring, position)) : null;
    games.push({
      week: w,
      opp: line?.opponent ?? null,
      played: on,
      points,
      snapPct: on && s!.tm_off_snp ? Math.round((100 * (s!.off_snp ?? 0)) / s!.tm_off_snp) / 100 : null,
    });
    if (on) played.push({ week: w, line: line!, points: points! });
  }
  const sumUp = (list: typeof played): WindowStats => {
    const t = empty();
    for (const { week, line, points } of list) {
      const s = line.stats;
      const n = (k: string) => s[k] ?? 0;
      const team = line.team ? totals.get(`${line.team}|${week}`) : undefined;
      t.games++;
      t.points += points;
      t.best = t.best === null ? points : Math.max(t.best, points);
      if (typeof s.pos_rank_half_ppr === "number" && s.pos_rank_half_ppr <= 12) t.top12++;
      if (n("tm_off_snp")) {
        t.snaps += n("off_snp");
        t.teamSnaps += n("tm_off_snp");
      }
      t.targets += n("rec_tgt");
      t.carries += n("rush_att");
      t.airYards += n("rec_air_yd");
      if (team) {
        t.teamTargets += team.targets;
        t.teamCarries += team.carries;
        t.teamAirYards += team.airYards;
      }
      t.receptions += n("rec");
      t.recYd += n("rec_yd");
      t.rushYd += n("rush_yd");
      t.passYd += n("pass_yd");
      t.passAtt += n("pass_att");
      t.passTd += n("pass_td");
      t.passInt += n("pass_int");
      t.rushTd += n("rush_td");
      t.recTd += n("rec_td");
      t.rzTouches += n("rush_rz_att") + n("rec_rz_tgt");
    }
    t.points = r1(t.points);
    return t;
  };
  return { games, windows: { season: sumUp(played), last5: sumUp(played.slice(-5)), last3: sumUp(played.slice(-3)) } };
}

// ------------------------------------------------------------------ metrics

export const GROUPS = ["points", "usage", "production", "outlook"] as const;
export type MetricGroup = (typeof GROUPS)[number];
export const GROUP_LABEL: Record<MetricGroup, string> = { points: "Fantasy points", usage: "Usage", production: "Yards & TDs", outlook: "Outlook" };

export type Metric = {
  key: string;
  label: string;
  group: MetricGroup;
  /** Only shown when a compared player plays one of these positions (all when missing). */
  positions?: string[];
  /** Lower wins (interceptions). */
  lowerIsBetter?: boolean;
  format: "pts" | "num" | "pct" | "signedPct";
  /** Counting stats follow the "per game / totals" switch. */
  counting?: boolean;
  hint?: string;
  value: (p: ComparePlayer, win: CompareWindow, perGame: boolean) => number | null;
};

const SKILL = ["RB", "WR", "TE"];
const per = (n: number, w: WindowStats, perGame: boolean) => (w.games === 0 ? null : perGame ? n / w.games : n);
const share = (n: number, of: number) => (of > 0 ? n / of : null);
const stat = (k: keyof WindowStats) => (p: ComparePlayer, win: CompareWindow, perGame: boolean) => per(p.windows[win][k] as number, p.windows[win], perGame);

export const METRICS: Metric[] = [
  { key: "points", label: "Fantasy points", group: "points", format: "pts", counting: true, value: stat("points"), hint: "In your league's scoring." },
  { key: "best", label: "Best game", group: "points", format: "pts", value: (p, w) => p.windows[w].best },
  { key: "top12", label: "Top-12 weeks", group: "points", format: "num", value: (p, w) => (p.windows[w].games ? p.windows[w].top12 : null), hint: "Games he finished top 12 at his position (Sleeper's half-PPR weekly rank)." },
  { key: "games", label: "Games played", group: "points", format: "num", value: (p, w) => p.windows[w].games },

  { key: "snapPct", label: "Snap share", group: "usage", format: "pct", positions: ["QB", ...SKILL], value: (p, w) => share(p.windows[w].snaps, p.windows[w].teamSnaps), hint: "Share of his team's offensive snaps in the games he played." },
  { key: "targets", label: "Targets", group: "usage", format: "num", counting: true, positions: SKILL, value: stat("targets") },
  { key: "tgtShare", label: "Target share", group: "usage", format: "pct", positions: SKILL, value: (p, w) => share(p.windows[w].targets, p.windows[w].teamTargets), hint: "His targets over all his team's targets in the games he played." },
  { key: "airShare", label: "Air yards share", group: "usage", format: "pct", positions: ["WR", "TE"], value: (p, w) => share(p.windows[w].airYards, p.windows[w].teamAirYards), hint: "How far downfield his targets were thrown, as a share of his team's. Big shares mean big-play chances." },
  { key: "carries", label: "Carries", group: "usage", format: "num", counting: true, positions: ["QB", "RB"], value: stat("carries") },
  { key: "carryShare", label: "Carry share", group: "usage", format: "pct", positions: ["RB"], value: (p, w) => share(p.windows[w].carries, p.windows[w].teamCarries), hint: "His carries over all his team's carries in the games he played." },
  { key: "receptions", label: "Catches", group: "usage", format: "num", counting: true, positions: SKILL, value: stat("receptions") },
  { key: "rzTouches", label: "Red-zone looks", group: "usage", format: "num", counting: true, positions: SKILL, value: stat("rzTouches"), hint: "Carries plus targets inside the 20." },
  { key: "passAtt", label: "Pass attempts", group: "usage", format: "num", counting: true, positions: ["QB"], value: stat("passAtt") },

  { key: "passYd", label: "Passing yards", group: "production", format: "num", counting: true, positions: ["QB"], value: stat("passYd") },
  { key: "passTd", label: "Passing TDs", group: "production", format: "num", counting: true, positions: ["QB"], value: stat("passTd") },
  { key: "passInt", label: "Interceptions", group: "production", format: "num", counting: true, positions: ["QB"], lowerIsBetter: true, value: stat("passInt") },
  { key: "rushYd", label: "Rushing yards", group: "production", format: "num", counting: true, positions: ["QB", ...SKILL], value: stat("rushYd") },
  { key: "recYd", label: "Receiving yards", group: "production", format: "num", counting: true, positions: SKILL, value: stat("recYd") },
  {
    key: "tds", label: "Rush + catch TDs", group: "production", format: "num", counting: true, positions: ["QB", ...SKILL],
    value: (p, w, pg) => per(p.windows[w].rushTd + p.windows[w].recTd, p.windows[w], pg),
  },
  {
    key: "ypt", label: "Yards per touch", group: "production", format: "num", positions: SKILL,
    value: (p, w) => { const x = p.windows[w]; return share(x.rushYd + x.recYd, x.carries + x.receptions); },
  },

  { key: "proj", label: "This week projected", group: "outlook", format: "pts", value: (p) => p.thisWeek?.projection ?? null, hint: "Same blended projection as Lineup (0 if he's out)." },
  { key: "floor", label: "This week floor", group: "outlook", format: "pts", value: (p) => p.thisWeek?.floor ?? null, hint: "8 in 10 games land between floor and ceiling." },
  { key: "ceiling", label: "This week ceiling", group: "outlook", format: "pts", value: (p) => p.thisWeek?.ceiling ?? null },
  { key: "rosPts", label: "Rest of season projected", group: "outlook", format: "pts", value: (p) => (p.ros.length ? r1(p.ros.reduce((a, w) => a + w.projection, 0)) : null), hint: "Projected points added up from this week through your league's last playoff week." },
  { key: "rosGames", label: "Games left", group: "outlook", format: "num", value: (p) => (p.ros.length ? p.ros.filter((w) => w.opponent).length : null) },
  {
    key: "rosMatchup", label: "Schedule ease", group: "outlook", format: "signedPct", positions: ["QB", "RB", "WR", "TE", "K"],
    value: (p) => { const m = p.ros.flatMap((w) => (w.matchup === null ? [] : [w.matchup])); return m.length ? Math.round((m.reduce((a, b) => a + b, 0) / m.length) * 100) / 100 : null; },
    hint: "How many more (+) or fewer (-) points his remaining opponents allow to his position than the average defense this season.",
  },
];

/** Metrics worth a row for these players: the chosen groups, at positions someone in the comparison plays. */
export function metricsFor(players: Pick<ComparePlayer, "position">[], groups: MetricGroup[]): Metric[] {
  const pos = new Set(players.map((p) => p.position));
  return METRICS.filter((m) => groups.includes(m.group) && (!m.positions || m.positions.some((x) => pos.has(x))));
}

/** A metric's value for a player, or null when it doesn't apply to his position. */
export function metricValue(m: Metric, p: ComparePlayer, win: CompareWindow, perGame: boolean): number | null {
  if (m.positions && !m.positions.includes(p.position)) return null;
  const v = m.value(p, win, perGame);
  return v === null || !Number.isFinite(v) ? null : v;
}

/** Index of the player(s) who lead a row (ties share it); none when fewer than two have a value or all are equal. */
export function leaders(values: (number | null)[], lowerIsBetter = false): number[] {
  const have = values.flatMap((v, i) => (v === null ? [] : [{ v: Math.round(v * 1000) / 1000, i }]));
  if (have.length < 2) return [];
  const best = lowerIsBetter ? Math.min(...have.map((x) => x.v)) : Math.max(...have.map((x) => x.v));
  const top = have.filter((x) => x.v === best).map((x) => x.i);
  return top.length === have.length ? [] : top;
}

export function formatMetric(m: Metric, v: number | null, perGame = true): string {
  if (v === null) return "–";
  if (m.format === "pct") return `${Math.round(v * 100)}%`;
  if (m.format === "signedPct") return `${v > 0 ? "+" : ""}${Math.round(v * 100)}%`;
  if (m.format === "pts") return v.toFixed(1);
  return m.counting && perGame ? v.toFixed(1) : Number.isInteger(v) ? String(v) : v.toFixed(1);
}

/** How many of the rows each player leads, for the one-line summary. */
export function leadCounts(players: ComparePlayer[], metrics: Metric[], win: CompareWindow, perGame: boolean): { counts: number[]; rows: number } {
  const counts = players.map(() => 0);
  let rows = 0;
  for (const m of metrics) {
    const top = leaders(players.map((p) => metricValue(m, p, win, perGame)), m.lowerIsBetter);
    if (!top.length) continue;
    rows++;
    for (const i of top) counts[i]++;
  }
  return { counts, rows };
}

/** Matchup label for a rest-of-season game. */
export function matchupLabel(m: number | null): "easy" | "tough" | "average" | null {
  if (m === null) return null;
  return m >= 0.1 ? "easy" : m <= -0.1 ? "tough" : "average";
}

/** Compare-page link for a set of player ids (keeps the chosen team). */
export function compareHref(leagueId: string, ids: string[], team?: number | string | null): string {
  const q = new URLSearchParams();
  if (team) q.set("team", String(team));
  if (ids.length) q.set("ids", [...new Set(ids)].join(","));
  const s = q.toString();
  return `/leagues/${leagueId}/season/compare${s ? `?${s}` : ""}`;
}

export const MAX_COMPARE = 6;

/** Ids from the ?ids= query: Sleeper player ids only, no repeats, at most MAX_COMPARE. */
export function parseIds(raw: string | string[] | undefined): string[] {
  const s = Array.isArray(raw) ? raw.join(",") : raw ?? "";
  return [...new Set(s.split(",").map((x) => x.trim()).filter((x) => /^[A-Za-z0-9]{1,12}$/.test(x)))].slice(0, MAX_COMPARE);
}

/** Last week counted as "rest of season": the league's final playoff week, at most 6 weeks out (as Waivers). */
export function rosLastWeek(settings: { playoff_week_start?: number; playoff_teams?: number } | null | undefined, week: number, maxWeeks = 6): number {
  const start = settings?.playoff_week_start || 15;
  const rounds = Math.ceil(Math.log2(Math.max(2, settings?.playoff_teams || 6)));
  return Math.max(week, Math.min(start + rounds - 1, week + maxWeeks - 1));
}
