// Helpers for turning messy uploaded ranking rows into clean, matchable
// player records, and matching them against Sleeper's player database.

import { buildInjuryReport, parseNflverseInjuries, type InjuryInfo, type PracticeReport } from "./injuries";

const SUFFIXES = ["jr", "sr", "ii", "iii", "iv", "v"];

// Strips punctuation, suffixes, and extra whitespace so names from different
// sources can be compared reliably, e.g. "Kenneth Walker III" and
// "Kenneth Walker" both normalize to "kenneth walker".
export function normalizePlayerName(raw: string): string {
  let name = raw
    .toLowerCase()
    .replace(/['’.]/g, "")
    .replace(/[^a-z0-9\s]/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  const parts = name.split(" ");
  if (parts.length > 1 && SUFFIXES.includes(parts[parts.length - 1])) {
    parts.pop();
  }
  return parts.join(" ");
}

// FantasyPros-style combined column: "Jahmyr Gibbs   DET (6)"
// Extracts { name, team, byeWeek } from a single messy string.
export function extractNameTeamBye(raw: string): {
  name: string;
  team: string | null;
  byeWeek: number | null;
} {
  const byeMatch = raw.match(/\((\d{1,2})\)\s*$/);
  const byeWeek = byeMatch ? Number(byeMatch[1]) : null;

  let withoutBye = raw.replace(/\(\d{1,2}\)\s*$/, "").trim();

  // Last "word" before the (now-removed) bye is usually the team code, e.g. "DET".
  const teamMatch = withoutBye.match(/\s([A-Z]{2,4})\s*$/);
  const team = teamMatch ? teamMatch[1] : null;
  const name = team
    ? withoutBye.slice(0, withoutBye.length - team.length).trim()
    : withoutBye;

  return { name, team, byeWeek };
}

// FantasyPros-style position column: "RB1", "WR12" -> { position: "RB", posRank: 1 }
export function extractPositionRank(raw: string): {
  position: string;
  posRank: number | null;
} {
  const match = raw.match(/^([A-Za-z]+)(\d+)?$/);
  if (!match) return { position: raw.trim().toUpperCase(), posRank: null };
  return {
    position: match[1].toUpperCase(),
    posRank: match[2] ? Number(match[2]) : null,
  };
}

export type SleeperPlayerLite = {
  player_id: string;
  full_name: string;
  position: string | null;
  team: string | null;
  search_rank: number | null;
};

const FANTASY_POSITIONS = new Set(["QB", "RB", "WR", "TE", "K", "DEF"]);

// Fetches Sleeper's full player database and trims it to fantasy-relevant
// players only. This is a genuinely large payload (multiple MB), so it
// should only be called from server-side code, and only when needed —
// never on every page load.
export async function fetchSleeperPlayersLite(): Promise<SleeperPlayerLite[]> {
  const res = await fetch("https://api.sleeper.app/v1/players/nfl", {
    cache: "no-store",
  });
  if (!res.ok) throw new Error("Could not load Sleeper's player database.");
  const raw = await res.json();

  const players: SleeperPlayerLite[] = [];
  for (const id of Object.keys(raw)) {
    const p = raw[id];
    if (!p || !p.position || !FANTASY_POSITIONS.has(p.position)) continue;
    if (p.position !== "DEF" && !p.full_name) continue;

    players.push({
      player_id: id,
      full_name: p.position === "DEF" ? p.full_name ?? id : p.full_name,
      position: p.position,
      team: p.team ?? null,
      search_rank: typeof p.search_rank === "number" ? p.search_rank : null,
    });
  }
  return players;
}

export type RawPlayer = {
  position?: string;
  espn_id?: string | number | null;
  birth_date?: string | null;
  full_name?: string;
  team?: string | null;
  depth_chart_order?: number | null;
  depth_chart_position?: string | null;
  injury_status?: string | null;
  injury_body_part?: string | null;
  injury_notes?: string | null;
  number?: number | string | null;
  years_exp?: number | null;
  age?: number | null;
  college?: string | null;
  status?: string | null;
  search_rank?: number | null;
};
let playersDb: { at: number; raw: Record<string, RawPlayer> } | null = null;

/**
 * Sleeper's full player database. It is several MB, too big for Next's fetch
 * cache, so it is kept in memory for 12 hours per server instance.
 */
async function sleeperPlayersDb(): Promise<Record<string, RawPlayer>> {
  if (playersDb && Date.now() - playersDb.at < 12 * 3600e3) return playersDb.raw;
  const res = await fetch("https://api.sleeper.app/v1/players/nfl", { cache: "no-store" });
  if (!res.ok) throw new Error("Could not load Sleeper's player database.");
  const raw = (await res.json()) as Record<string, RawPlayer>;
  playersDb = { at: Date.now(), raw };
  return raw;
}

/** Name + position key used to match players across sites ("amonra st brown|WR"): suffixes and punctuation dropped. */
export function nameKey(name: string, position: string): string {
  const n = name.toLowerCase().replace(/\b(jr|sr|ii|iii|iv|v)\b\.?/g, "").replace(/[^a-z]/g, "");
  return `${n}|${position}`;
}

/**
 * ESPN player id -> Sleeper player id (fantasy positions only), to line ESPN's numbers up with ours.
 * Sleeper's espn_id is missing for many newer players, so `byName` (unique name + position) is the fallback.
 */
export async function fetchEspnToSleeperIds(): Promise<{ byEspnId: Map<string, string>; byName: Map<string, string> }> {
  const raw = await sleeperPlayersDb();
  const byEspnId = new Map<string, string>();
  const names = new Map<string, string[]>();
  for (const [id, p] of Object.entries(raw)) {
    if (!p?.position || !FANTASY_POSITIONS.has(p.position)) continue;
    if (p.espn_id != null) byEspnId.set(String(p.espn_id), id);
    if (p.full_name) {
      const k = nameKey(p.full_name, p.position);
      names.set(k, [...(names.get(k) ?? []), id]);
    }
  }
  const byName = new Map([...names].filter(([, v]) => v.length === 1).map(([k, v]) => [k, v[0]]));
  return { byEspnId, byName };
}

/** Birth dates by Sleeper player id (fantasy positions only), for age curves. */
export async function fetchPlayerBirthDates(): Promise<Map<string, string>> {
  const raw = await sleeperPlayersDb();
  const map = new Map<string, string>();
  for (const [id, p] of Object.entries(raw)) {
    if (p?.birth_date && p.position && FANTASY_POSITIONS.has(p.position)) map.set(id, p.birth_date);
  }
  return map;
}

export type DepthChartRow = { id: string; name: string; team: string | null; position: string; depthOrder: number | null; injuryStatus: string | null };

/** Every running back on an NFL team with his place on Sleeper's depth chart (1 = starter), for handcuffs. */
export async function fetchRbDepthChart(): Promise<DepthChartRow[]> {
  const raw = await sleeperPlayersDb();
  const rows: DepthChartRow[] = [];
  for (const [id, p] of Object.entries(raw)) {
    if (p?.position !== "RB" || !p.team) continue;
    rows.push({
      id,
      name: p.full_name ?? id,
      team: p.team,
      position: "RB",
      depthOrder: p.depth_chart_position === "RB" && typeof p.depth_chart_order === "number" ? p.depth_chart_order : null,
      injuryStatus: p.injury_status ?? null,
    });
  }
  return rows;
}

export type PlayerProfile = {
  id: string;
  name: string;
  position: string;
  team: string | null;
  number: string | null;
  age: number | null;
  yearsExp: number | null;
  college: string | null;
  injuryStatus: string | null;
};

const DEPTH_GROUP: Record<string, string[]> = {
  QB: ["QB"],
  RB: ["RB", "FB"],
  WR: ["WR", "LWR", "RWR", "SWR"],
  TE: ["TE"],
  K: ["K", "PK"],
};

/** Who's who at a player's position on his NFL team, in Sleeper's depth-chart order (1 = starter). */
export function depthChartFor(
  raw: Record<string, RawPlayer>,
  team: string,
  position: string
): DepthChartRow[] {
  const group = DEPTH_GROUP[position] ?? [position];
  const rows: DepthChartRow[] = [];
  for (const [id, p] of Object.entries(raw)) {
    if (p?.team !== team || p.position !== position) continue;
    const order = typeof p.depth_chart_order === "number" && group.includes(p.depth_chart_position ?? "") ? p.depth_chart_order : null;
    rows.push({ id, name: p.full_name ?? id, team, position, depthOrder: order, injuryStatus: p.injury_status ?? null });
  }
  // Players with no depth-chart spot (practice squad, just signed) go last and only show when the chart is thin.
  const ranked = rows.filter((r) => r.depthOrder !== null).sort((a, b) => a.depthOrder! - b.depthOrder!);
  return ranked.length ? ranked : rows;
}

/** One player's basics plus his team's depth chart at his position, from Sleeper's player database. */
export async function fetchPlayerProfile(id: string): Promise<{ profile: PlayerProfile; depth: DepthChartRow[] } | null> {
  const raw = await sleeperPlayersDb();
  const p = raw[id];
  if (!p?.position) return null;
  const profile: PlayerProfile = {
    id,
    name: p.position === "DEF" ? `${id} D/ST` : p.full_name ?? id,
    position: p.position,
    team: p.team ?? null,
    number: p.number != null ? String(p.number) : null,
    age: typeof p.age === "number" ? p.age : null,
    yearsExp: typeof p.years_exp === "number" ? p.years_exp : null,
    college: p.college ?? null,
    injuryStatus: p.injury_status ?? null,
  };
  const depth = p.team && p.position !== "DEF" ? depthChartFor(raw, p.team, p.position) : [];
  return { profile, depth };
}

// Builds a lookup from normalized name (+ position, when available) to a
// Sleeper player, for fast matching of uploaded ranking rows.
export function buildPlayerMatchIndex(players: SleeperPlayerLite[]) {
  const byNameAndPosition = new Map<string, SleeperPlayerLite>();
  const byNameOnly = new Map<string, SleeperPlayerLite>();
  const byNameAndTeam = new Map<string, SleeperPlayerLite>();

  for (const player of players) {
    const normalized = normalizePlayerName(player.full_name);
    if (player.team) byNameAndTeam.set(`${normalized}|${player.team}`, player);
    if (player.position) {
      byNameAndPosition.set(`${normalized}|${player.position}`, player);
    }
    // Only keep a name-only fallback if it's unambiguous.
    if (!byNameOnly.has(normalized)) {
      byNameOnly.set(normalized, player);
    } else {
      byNameOnly.delete(normalized);
    }
  }

  return {
    match(name: string, position: string | null, team?: string | null): SleeperPlayerLite | null {
      const normalized = normalizePlayerName(name);
      // Same name and team settles most look-alikes (two players named Josh Allen, etc.).
      if (team) {
        const onTeam = byNameAndTeam.get(`${normalized}|${team}`);
        if (onTeam && (!position || onTeam.position === position)) return onTeam;
      }
      if (position) {
        const exact = byNameAndPosition.get(`${normalized}|${position}`);
        if (exact) return exact;
      }
      return byNameOnly.get(normalized) ?? null;
    },
  };
}

/** Every fantasy-position player on an NFL team (plus anyone in `keep`), from the cached player database. */
export async function fetchFantasyPlayers(keep: Set<string> = new Set()): Promise<{ id: string; name: string; position: string; team: string | null; searchRank: number | null }[]> {
  const raw = await sleeperPlayersDb();
  const out: { id: string; name: string; position: string; team: string | null; searchRank: number | null }[] = [];
  for (const [id, p] of Object.entries(raw)) {
    if (!p?.position || !FANTASY_POSITIONS.has(p.position)) continue;
    if (!p.team && !keep.has(id)) continue;
    out.push({ id, name: p.position === "DEF" ? `${id} D/ST` : p.full_name ?? id, position: p.position, team: p.team ?? null, searchRank: typeof p.search_rank === "number" ? p.search_rank : null });
  }
  return out;
}

/** Team, years in the NFL and depth-chart order (1 = listed starter) for every fantasy RB/WR/TE/QB, from Sleeper. */
export async function fetchDepthInfo(): Promise<Map<string, { name: string; position: string; team: string | null; yearsExp: number | null; depthOrder: number | null }>> {
  const raw = await sleeperPlayersDb();
  const out = new Map<string, { name: string; position: string; team: string | null; yearsExp: number | null; depthOrder: number | null }>();
  for (const [id, p] of Object.entries(raw)) {
    if (!p?.position || !["QB", "RB", "WR", "TE"].includes(p.position)) continue;
    // WRs are listed by slot (LWR / RWR / SWR), so the top of any WR slot counts as a starter.
    const slotOk = p.depth_chart_position === p.position || (p.position === "WR" && /WR$/.test(p.depth_chart_position ?? ""));
    out.set(id, {
      name: p.full_name ?? id,
      position: p.position,
      team: p.team ?? null,
      yearsExp: typeof p.years_exp === "number" ? p.years_exp : null,
      depthOrder: slotOk && typeof p.depth_chart_order === "number" ? p.depth_chart_order : null,
    });
  }
  return out;
}

/** Name and position by Sleeper player id (fantasy positions only), from the cached player database. */
export async function fetchPlayerNames(): Promise<Map<string, { name: string; position: string }>> {
  const raw = await sleeperPlayersDb();
  const out = new Map<string, { name: string; position: string }>();
  for (const [id, p] of Object.entries(raw)) {
    if (!p?.position) continue;
    out.set(id, { name: p.full_name ?? id, position: p.position });
  }
  return out;
}

let practiceCache: { at: number; season: number; map: Map<string, PracticeReport> } | null = null;

/** nflverse's copy of the NFL practice report for a season (credit: nflverse), refreshed hourly. Empty if unavailable. */
async function fetchPracticeReport(season: number): Promise<Map<string, PracticeReport>> {
  if (practiceCache && practiceCache.season === season && Date.now() - practiceCache.at < 3600e3) return practiceCache.map;
  try {
    const res = await fetch(`https://github.com/nflverse/nflverse-data/releases/download/injuries/injuries_${season}.csv`, { cache: "no-store" });
    const map = res.ok ? parseNflverseInjuries(await res.text()) : new Map<string, PracticeReport>();
    practiceCache = { at: Date.now(), season, map };
    return map;
  } catch {
    return new Map();
  }
}

/**
 * Injury status (Sleeper) plus the latest NFL practice report (nflverse) for
 * every fantasy player with injury news, keyed by Sleeper player id. Statuses
 * here can be up to 12 hours old; pages with this week's projections override
 * them with Sleeper's live status (withLiveStatus). Never throws: no report
 * just means no injury tags.
 */
export async function fetchInjuryReport(season: number = new Date().getUTCMonth() < 2 ? new Date().getUTCFullYear() - 1 : new Date().getUTCFullYear()): Promise<Map<string, InjuryInfo>> {
  try {
    const [raw, practice] = await Promise.all([sleeperPlayersDb(), fetchPracticeReport(season)]);
    return buildInjuryReport(raw, practice);
  } catch {
    return new Map();
  }
}
