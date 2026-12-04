// Injury status and practice reports for every fantasy player.
//
// Two free sources (terms in docs/projections/data-sources-and-going-public.md):
// - Sleeper's player database: game status (Questionable, Doubtful, Out, IR,
//   PUP, Sus), body part and notes. Sleeper's free API is for non-commercial
//   use; a paid app needs a Sleeper data license or another feed.
// - nflverse's copy of the NFL's official practice report (free with credit; terms in docs/projections/data-sources-and-going-public.md):
//   whether he practiced fully, was limited or did not practice, for the
//   latest week that report covers. Sleeper's free API has no practice data.
//
// Display and explanation only: nothing here changes a projection, value or
// board order. The existing rule stays as it was: players Sleeper lists as
// Out / IR / Sus / PUP / NA project 0 this week (sleeperSeason WILL_NOT_PLAY).

import { normalizePlayerName } from "./players";

export type PracticeReport = {
  week: number;
  /** DNP = did not practice, LP = limited, FP = full. */
  level: "DNP" | "LP" | "FP";
  /** The injury listed on the practice report, if any. */
  injury: string | null;
  /** The official game status on the final report (Questionable, Doubtful, Out), if one was given. */
  gameStatus: string | null;
};

export type InjuryInfo = {
  /** Sleeper's status: Questionable, Doubtful, Out, IR, PUP, Sus, NA, or null when healthy. */
  status: string | null;
  bodyPart: string | null;
  notes: string | null;
  practice: PracticeReport | null;
};

export type InjurySeverity = "out" | "doubtful" | "questionable" | null;

const OUT = new Set(["Out", "IR", "PUP", "Sus", "NA", "COV", "DNR"]);

export function injurySeverity(status: string | null | undefined): InjurySeverity {
  if (!status) return null;
  if (OUT.has(status)) return "out";
  if (status === "Doubtful") return "doubtful";
  if (status === "Questionable") return "questionable";
  return null;
}

/** Short tag text: Q, D, O, IR, PUP, SUS. */
export function injuryShort(status: string | null | undefined): string | null {
  if (!status) return null;
  const map: Record<string, string> = { Questionable: "Q", Doubtful: "D", Out: "O", Sus: "SUS", NA: "NA", COV: "COV", DNR: "DNR" };
  return map[status] ?? status.toUpperCase();
}

const STATUS_WORDS: Record<string, [string, string]> = {
  Questionable: ["Questionable", "Game-time decision; most questionable players do play."],
  Doubtful: ["Doubtful", "Rarely plays."],
  Out: ["Out", "Not playing this week."],
  IR: ["On injured reserve", "Out at least 4 games."],
  PUP: ["On the PUP list", "Out for now."],
  Sus: ["Suspended", ""],
  NA: ["Not with the team", ""],
  COV: ["Out (illness list)", ""],
  DNR: ["Not on the active roster", ""],
};

const PRACTICE_WORDS: Record<PracticeReport["level"], string> = {
  DNP: "did not practice",
  LP: "limited in practice",
  FP: "full practice",
};

/** One plain sentence for a tooltip or a Claude answer, e.g. "Questionable (hamstring). Week 13 practice: limited." */
export function describeInjury(info: InjuryInfo | null | undefined): string | null {
  if (!info) return null;
  const parts: string[] = [];
  if (info.status) {
    const [word, meaning] = STATUS_WORDS[info.status] ?? [info.status, ""];
    const body = info.bodyPart ? ` (${info.bodyPart.toLowerCase()})` : "";
    parts.push(`${word}${body}.${meaning ? ` ${meaning}` : ""}`);
  }
  if (info.notes) parts.push(info.notes.trim().replace(/\.?$/, "."));
  if (info.practice) {
    const p = info.practice;
    const inj = p.injury && !info.bodyPart ? ` (${p.injury.toLowerCase()})` : "";
    const gs = p.gameStatus ? `, listed ${p.gameStatus}` : "";
    parts.push(`Week ${p.week} NFL practice report: ${PRACTICE_WORDS[p.level]}${inj}${gs}.`);
  }
  return parts.length ? parts.join(" ") : null;
}

/** Worth showing at all: a game status, or a practice report that wasn't a plain full practice. */
export function hasInjuryNews(info: InjuryInfo | null | undefined): info is InjuryInfo {
  if (!info) return false;
  if (info.status) return true;
  return Boolean(info.practice && (info.practice.level !== "FP" || info.practice.injury || info.practice.gameStatus));
}

/** Compact object for Claude tool answers (null when healthy). */
export function injuryForTool(info: InjuryInfo | null | undefined) {
  if (!hasInjuryNews(info)) return null;
  return {
    status: info.status,
    bodyPart: info.bodyPart,
    practice: info.practice ? { week: info.practice.week, level: info.practice.level, gameStatus: info.practice.gameStatus } : null,
    summary: describeInjury(info),
  };
}

function practiceLevel(raw: string): PracticeReport["level"] | null {
  const s = raw.toLowerCase();
  if (s.startsWith("did not")) return "DNP";
  if (s.startsWith("limited")) return "LP";
  if (s.startsWith("full")) return "FP";
  return null;
}

// nflverse uses a few team codes that differ from Sleeper's.
const TEAM_FIX: Record<string, string> = { LA: "LAR", JAC: "JAX", WSH: "WAS", OAK: "LV", SD: "LAC", STL: "LAR" };
export const sleeperTeam = (t: string | null | undefined) => (t ? TEAM_FIX[t] ?? t : null);

function splitCsvLine(line: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      out.push(cur);
      cur = "";
    } else cur += c;
  }
  out.push(cur);
  return out;
}

const FANTASY = new Set(["QB", "RB", "WR", "TE", "K", "FB"]);

/**
 * Parses nflverse's injuries_<season>.csv (one row per player per week) into
 * each player's latest regular- or post-season practice report, keyed by
 * `normalized name|team`.
 */
export function parseNflverseInjuries(csv: string): Map<string, PracticeReport> {
  const lines = csv.split(/\r?\n/).filter(Boolean);
  if (!lines.length) return new Map();
  const head = splitCsvLine(lines[0]);
  const col = (name: string) => head.indexOf(name);
  const iWeek = col("week"), iTeam = col("team"), iPos = col("position"), iName = col("full_name");
  const iStatus = col("report_status"), iPrac = col("practice_status"), iInj = col("report_primary_injury"), iPInj = col("practice_primary_injury"), iType = col("season_type");
  if ([iWeek, iTeam, iName, iPrac].some((i) => i < 0)) return new Map();
  // Weeks in the postseason continue after the regular season, so sort by (type, week).
  const order = (type: string, week: number) => (type === "POST" ? 100 : 0) + week;
  const latest = new Map<string, { ord: number; rep: PracticeReport }>();
  for (const line of lines.slice(1)) {
    const f = splitCsvLine(line);
    if (iPos >= 0 && !FANTASY.has(f[iPos])) continue;
    const level = practiceLevel(f[iPrac] ?? "");
    if (!level) continue;
    const week = Number(f[iWeek]);
    const ord = order(iType >= 0 ? f[iType] : "REG", week);
    const key = `${normalizePlayerName(f[iName])}|${sleeperTeam(f[iTeam])}`;
    const prev = latest.get(key);
    if (prev && prev.ord > ord) continue;
    const injury = (iInj >= 0 && f[iInj]) || (iPInj >= 0 && f[iPInj]) || null;
    latest.set(key, {
      ord,
      rep: { week, level, injury: injury && !/not injury related/i.test(injury) ? injury : null, gameStatus: (iStatus >= 0 && f[iStatus]) || null },
    });
  }
  // Only the latest week anyone was reported for counts: an older row means he wasn't on this week's report.
  const maxOrd = Math.max(0, ...[...latest.values()].map((v) => v.ord));
  const out = new Map<string, PracticeReport>();
  for (const [k, v] of latest) if (v.ord === maxOrd) out.set(k, v.rep);
  return out;
}

export type SleeperInjuryFields = {
  full_name?: string;
  position?: string;
  team?: string | null;
  injury_status?: string | null;
  injury_body_part?: string | null;
  injury_notes?: string | null;
};

/** Joins Sleeper's player fields with the practice report. Only players with something to say are kept. */
export function buildInjuryReport(players: Record<string, SleeperInjuryFields>, practice: Map<string, PracticeReport>): Map<string, InjuryInfo> {
  const out = new Map<string, InjuryInfo>();
  for (const [id, p] of Object.entries(players)) {
    if (!p?.position || !FANTASY.has(p.position) || !p.full_name) continue;
    const rep = p.team ? practice.get(`${normalizePlayerName(p.full_name)}|${p.team}`) ?? null : null;
    const info: InjuryInfo = {
      status: p.injury_status ?? null,
      bodyPart: p.injury_body_part ?? null,
      notes: p.injury_notes ?? null,
      practice: rep,
    };
    if (hasInjuryNews(info)) out.set(id, info);
  }
  return out;
}

/** Overrides the (up to 12 hours old) player-database status with Sleeper's live one from this week's projections. */
export function withLiveStatus(info: InjuryInfo | undefined, liveStatus: string | null | undefined): InjuryInfo | null {
  if (liveStatus === undefined) return info ?? null;
  const merged: InjuryInfo = info ? { ...info, status: liveStatus } : { status: liveStatus, bodyPart: null, notes: null, practice: null };
  if (!liveStatus && info?.status) {
    merged.bodyPart = null;
    merged.notes = null;
  }
  return hasInjuryNews(merged) ? merged : null;
}
