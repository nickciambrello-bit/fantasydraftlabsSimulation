// Turns a rankings export (CSV or Excel) or text pasted from a rankings page
// into clean rows, and recognizes the common layouts so nobody has to map
// columns by hand: FantasyPros cheat sheets and ADP exports, Footballguys
// rankings, and plain numbered lists.
//
// This only reads what the person brings: rankings they exported or copied
// from their own account. We never scrape or redistribute paid rankings
// (docs/projections/data-sources-and-going-public.md).

import Papa from "papaparse";

export type RawRow = Record<string, string>;

export type Mapping = {
  nameCol: string;
  /** The name column also holds team/position/bye, e.g. "Jahmyr Gibbs DET (6)" or "Christian McCaffrey (SF - RB)". */
  nameCombined: boolean;
  positionCol: string;
  /** Position has a rank on the end, e.g. "RB1". */
  positionCombined: boolean;
  teamCol: string;
  byeCol: string;
  /** "" = use the row order as the rank. */
  rankCol: string;
  adpCol: string;
};

export const EMPTY_MAPPING: Mapping = { nameCol: "", nameCombined: false, positionCol: "", positionCombined: false, teamCol: "", byeCol: "", rankCol: "", adpCol: "" };

export type ParsedRanking = {
  rank: number | null;
  adp: number | null;
  playerNameRaw: string;
  playerNameClean: string;
  position: string | null;
  team: string | null;
  byeWeek: number | null;
};

export type DetectedSource = "FantasyPros" | "Footballguys" | "list" | "other";

const POSITIONS = new Set(["QB", "RB", "WR", "TE", "K", "DEF"]);
const POSITION_ALIASES: Record<string, string> = { DST: "DEF", "D/ST": "DEF", DS: "DEF", D: "DEF", PK: "K", FB: "RB" };

export function cleanPosition(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const m = raw.trim().toUpperCase().match(/^(D\/ST|[A-Z]+)/);
  if (!m) return null;
  const pos = POSITION_ALIASES[m[1]] ?? m[1];
  return POSITIONS.has(pos) ? pos : null;
}

// Team codes other sites use that differ from Sleeper's.
const TEAM_ALIASES: Record<string, string> = { JAC: "JAX", LA: "LAR", WSH: "WAS", OAK: "LV", SD: "LAC", STL: "LAR", GBP: "GB", KCC: "KC", NEP: "NE", NOS: "NO", SFO: "SF", TBB: "TB", LVR: "LV", ARZ: "ARI", BLT: "BAL", CLV: "CLE", HST: "HOU" };
export const NFL_TEAMS = new Set([
  "ARI", "ATL", "BAL", "BUF", "CAR", "CHI", "CIN", "CLE", "DAL", "DEN", "DET", "GB", "HOU", "IND", "JAX", "KC",
  "LAC", "LAR", "LV", "MIA", "MIN", "NE", "NO", "NYG", "NYJ", "PHI", "PIT", "SEA", "SF", "TB", "TEN", "WAS",
]);

export function cleanTeam(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const t = raw.trim().toUpperCase();
  const fixed = TEAM_ALIASES[t] ?? t;
  return NFL_TEAMS.has(fixed) ? fixed : null;
}

// Team names, for defenses listed as "San Francisco 49ers" or "49ers D/ST".
const TEAM_NAMES: Record<string, string> = {
  cardinals: "ARI", falcons: "ATL", ravens: "BAL", bills: "BUF", panthers: "CAR", bears: "CHI", bengals: "CIN", browns: "CLE",
  cowboys: "DAL", broncos: "DEN", lions: "DET", packers: "GB", texans: "HOU", colts: "IND", jaguars: "JAX", chiefs: "KC",
  chargers: "LAC", rams: "LAR", raiders: "LV", dolphins: "MIA", vikings: "MIN", patriots: "NE", saints: "NO", giants: "NYG",
  jets: "NYJ", eagles: "PHI", steelers: "PIT", seahawks: "SEA", "49ers": "SF", niners: "SF", buccaneers: "TB", bucs: "TB",
  titans: "TEN", commanders: "WAS",
};

/** The team code for a defense written as a team name, e.g. "Philadelphia Eagles" or "Eagles D/ST". */
export function teamFromDefenseName(name: string): string | null {
  const words = name.toLowerCase().replace(/d\/st|dst|defense/g, " ").split(/\s+/).filter(Boolean);
  for (const w of words) if (TEAM_NAMES[w]) return TEAM_NAMES[w];
  const code = cleanTeam(words[0] ?? "");
  return code;
}

/**
 * Splits a name column that also carries other details:
 * "Jahmyr Gibbs   DET (6)", "Christian McCaffrey (SF - RB)", "Bijan Robinson RB ATL".
 */
export function splitCombinedName(raw: string): { name: string; team: string | null; position: string | null; byeWeek: number | null } {
  let s = raw.replace(/\s+/g, " ").trim();
  let team: string | null = null;
  let position: string | null = null;
  let byeWeek: number | null = null;

  // "(SF - RB)" or "(SF RB)" or "(RB - SF)"
  const paren = s.match(/\(([A-Za-z]{1,4})\s*[-,]?\s*([A-Za-z/]{1,4})\)\s*$/);
  if (paren) {
    const [a, b] = [paren[1], paren[2]];
    if (cleanPosition(b) && cleanTeam(a)) [team, position] = [cleanTeam(a), cleanPosition(b)];
    else if (cleanPosition(a) && cleanTeam(b)) [team, position] = [cleanTeam(b), cleanPosition(a)];
    if (team || position) s = s.slice(0, paren.index).trim();
  }
  // "(6)" bye week
  const bye = s.match(/\((\d{1,2})\)\s*$/);
  if (bye) {
    byeWeek = Number(bye[1]);
    s = s.slice(0, bye.index).trim();
  }
  // Trailing team / position codes: "Bijan Robinson RB ATL", "Jahmyr Gibbs DET"
  for (let i = 0; i < 2; i++) {
    const m = s.match(/\s([A-Z]{1,4}|D\/ST)$/);
    if (!m) break;
    const code = m[1];
    if (!team && cleanTeam(code)) team = cleanTeam(code);
    else if (!position && cleanPosition(code) && code === code.toUpperCase()) position = cleanPosition(code);
    else break;
    s = s.slice(0, m.index).trim();
  }
  return { name: s.replace(/[,\-–]+$/, "").trim(), team, position, byeWeek };
}

const num = (v: string | undefined) => {
  if (v === undefined) return null;
  const n = Number(String(v).replace(/[^0-9.]/g, ""));
  return String(v).trim() && Number.isFinite(n) && n > 0 ? n : null;
};

const norm = (h: string) => h.toLowerCase().replace(/[^a-z#]/g, "");
const looksLikeName = (v: string) => /[A-Za-z]{2,}[ .'’-]+[A-Za-z]/.test(v) && !/^\d+$/.test(v);

/** Picks columns from the header names, checking a few values so "Overall" (a name column in some FantasyPros files) isn't taken for a rank. */
export function detectMapping(headers: string[], rows: RawRow[]): { mapping: Mapping; source: DetectedSource } {
  const sample = rows.slice(0, 25);
  const share = (h: string, test: (v: string) => boolean) => (sample.length ? sample.filter((r) => test(String(r[h] ?? "").trim())).length / sample.length : 0);
  const find = (names: string[], test?: (h: string) => boolean) => {
    for (const n of names) {
      const h = headers.find((x) => norm(x) === n && (!test || test(x)));
      if (h) return h;
    }
    return "";
  };

  const numeric = (h: string) => share(h, (v) => num(v) !== null) >= 0.8;
  const nameLike = (h: string) => share(h, looksLikeName) >= 0.6;

  let nameCol = find(["playername", "player", "name", "playerteam", "playernamebye", "overall"], nameLike);
  if (!nameCol) nameCol = headers.find(nameLike) ?? "";
  const positionCol = find(["pos", "position", "posrank", "positionrank"], (h) => share(h, (v) => !!cleanPosition(v)) >= 0.6);
  const teamCol = find(["team", "tm", "nflteam"], (h) => share(h, (v) => !!cleanTeam(v)) >= 0.6);
  const byeCol = find(["bye", "byeweek", "byewk"], numeric);
  const rankCol = find(["rk", "rank", "ecr", "overallrank", "ovr", "#", "overall", "consensus", "ovrrank"], numeric);
  const adpCol = find(["adp", "avg", "average", "avgadp", "consensusadp"], numeric);

  const mapping: Mapping = {
    nameCol,
    nameCombined: !!nameCol && share(nameCol, (v) => /\(\d{1,2}\)\s*$|\([A-Z]{2,4}\s*-\s*[A-Z/]{1,4}\)\s*$|\s[A-Z]{2,4}\s*$/.test(v)) >= 0.5,
    positionCol,
    positionCombined: !!positionCol && share(positionCol, (v) => /^[A-Za-z/]+\d+$/.test(v)) >= 0.5,
    teamCol,
    byeCol,
    rankCol,
    adpCol: adpCol === rankCol ? "" : adpCol,
  };

  const h = headers.map(norm);
  const source: DetectedSource =
    h.includes("tiers") || h.includes("ecrvsadp") || h.includes("sosseason") || h.includes("bestrank") || (h.includes("best") && h.includes("worst")) || (h.includes("sleeper") && h.includes("espn") && h.includes("avg"))
      ? "FantasyPros"
      : h.some((x) => x.includes("fbg")) || h.includes("dodds") || h.includes("tremblay") || h.includes("henry") || h.includes("waldman")
        ? "Footballguys"
        : "other";
  return { mapping, source };
}

/** Applies a column mapping to rows. Rows without a name are dropped; rank falls back to row order. */
export function applyMapping(rows: RawRow[], mapping: Mapping): ParsedRanking[] {
  const out: ParsedRanking[] = [];
  for (const row of rows) {
    const raw = mapping.nameCol ? String(row[mapping.nameCol] ?? "").trim() : "";
    if (!raw) continue;
    let name = raw;
    let team = mapping.teamCol ? cleanTeam(row[mapping.teamCol]) : null;
    let position = mapping.positionCol ? cleanPosition(row[mapping.positionCol]) : null;
    let byeWeek = mapping.byeCol ? num(row[mapping.byeCol]) : null;
    if (mapping.nameCombined) {
      const x = splitCombinedName(raw);
      name = x.name;
      team = team ?? x.team;
      position = position ?? x.position;
      byeWeek = byeWeek ?? x.byeWeek;
    }
    if (!looksLikeName(name) && !/^[A-Za-z]{2,}$/.test(name)) continue; // header repeats, tier labels
    if (position === "DEF" && !team) team = teamFromDefenseName(name);
    out.push({
      rank: mapping.rankCol ? num(row[mapping.rankCol]) : out.length + 1,
      adp: mapping.adpCol ? num(row[mapping.adpCol]) : null,
      playerNameRaw: raw,
      playerNameClean: name,
      position,
      team,
      byeWeek,
    });
  }
  return out;
}

/**
 * A pasted list with no usable header: one player per line, in rank order.
 * "1. Bijan Robinson, RB, ATL", "Ja'Marr Chase (CIN - WR)", "3  Jahmyr Gibbs  DET  RB".
 */
export function parsePlainList(text: string): ParsedRanking[] {
  const out: ParsedRanking[] = [];
  for (const line of text.split(/\r?\n/)) {
    const cells = line.split(/\t|,|\s{2,}|\s\|\s/).map((c) => c.trim()).filter(Boolean);
    if (!cells.length) continue;
    let rank: number | null = null;
    if (/^\d+\.?$/.test(cells[0])) rank = Number(cells.shift()!.replace(".", ""));
    else {
      const lead = cells[0].match(/^(\d+)[.)]\s+(.*)$/);
      if (lead) {
        rank = Number(lead[1]);
        cells[0] = lead[2];
      }
    }
    let team: string | null = null;
    let position: string | null = null;
    let byeWeek: number | null = null;
    const nameParts: string[] = [];
    for (const c of cells) {
      if (!team && cleanTeam(c) && c === c.toUpperCase()) team = cleanTeam(c);
      else if (!position && cleanPosition(c) && /^[A-Z/]+\d*$/.test(c)) position = cleanPosition(c);
      else if (/^\d+(\.\d+)?$/.test(c)) continue; // bye weeks, ADP, points
      else nameParts.push(c);
    }
    if (!nameParts.length) continue;
    const x = splitCombinedName(nameParts[0]);
    team = team ?? x.team;
    position = position ?? x.position;
    byeWeek = x.byeWeek;
    if (!looksLikeName(x.name) && !(position === "DEF" && x.name)) continue;
    if (position === "DEF" && !team) team = teamFromDefenseName(x.name);
    out.push({ rank: rank ?? out.length + 1, adp: null, playerNameRaw: line.trim(), playerNameClean: x.name, position, team, byeWeek });
  }
  return out;
}

/** Splits pasted text into a header + rows (tab-separated from a web page, or CSV), or null when it has no recognizable header. */
export function parsePastedTable(text: string): { headers: string[]; rows: RawRow[] } | null {
  const trimmed = text.trim();
  if (!trimmed) return null;
  const firstLine = trimmed.split(/\r?\n/)[0];
  const delimiter = firstLine.includes("\t") ? "\t" : firstLine.includes(",") ? "," : "";
  if (!delimiter) return null;
  const parsed = Papa.parse<RawRow>(trimmed, { header: true, skipEmptyLines: true, delimiter });
  const headers = (parsed.meta.fields ?? []).map((h) => h.trim()).filter(Boolean);
  if (headers.length < 2 || !parsed.data.length) return null;
  // A header row has words, not a player: "RK  PLAYER NAME  TEAM" vs "1  Bijan Robinson  ATL".
  const known = headers.filter((h) => ["rk", "rank", "player", "playername", "name", "pos", "position", "team", "tm", "bye", "adp", "ecr", "tiers", "tier", "overall"].includes(norm(h)));
  if (!known.length) return null;
  const rows = parsed.data.map((r) => {
    const o: RawRow = {};
    for (const [k, v] of Object.entries(r)) o[k.trim()] = String(v ?? "").trim();
    return o;
  });
  return { headers, rows };
}
