// The player pop-up: tap any player's name to see a short weekly write-up, his
// week-by-week fantasy points this season and his team's depth chart at his
// position.
//
// Everything here restates data the app already has. Nothing changes a
// projection, a ranking or a recommendation:
// - weekly results: Sleeper's per-player stat lines, scored with the league's
//   own settings (statPoints, the same scoring the rest of the app uses);
// - this week: the same blended projection and O/U, boom and dud line as
//   start/sit and waivers;
// - depth chart: Sleeper's player database (lib/players depthChartFor);
// - write-up: written by Claude once a week from these facts
//   (scripts/write-player-notes.ts, data/player-writeups.json), or, when there
//   is none for this week, put together here from the same facts
//   (autoWriteup). No licensed news text is used.

import { describeInjury, hasInjuryNews, type InjuryInfo } from "./injuries";
import type { DepthChartRow, PlayerProfile } from "./players";
import type { SignalNoise } from "./signalNoise";
import { statPoints } from "./sleeperSeason";

/** One week of Sleeper's per-player stats endpoint (null weeks: bye, or no game logged). */
export type SleeperWeekEntry = {
  week?: number;
  opponent?: string | null;
  team?: string | null;
  stats?: Record<string, number>;
} | null;

export type GameRow = {
  week: number;
  opp: string | null;
  /** False for a bye or a game he missed. */
  played: boolean;
  points: number | null;
  /** Share of his team's offensive snaps, 0-1. */
  snapPct: number | null;
  /** Short box score, e.g. "6-82-1, 9 tgt". */
  line: string;
  /** Sleeper's half-PPR rank at his position that week. */
  posRank: number | null;
};

const r1 = (x: number) => Math.round(x * 10) / 10;

/** Short box score for one game, by position. */
export function boxScore(s: Record<string, number>, position: string): string {
  const n = (k: string) => s[k] ?? 0;
  const td = (k: string) => (n(k) ? `, ${n(k)} TD` : "");
  if (position === "QB") {
    const parts = [`${n("pass_cmp")}/${n("pass_att")}, ${n("pass_yd")} yd, ${n("pass_td")} TD`];
    if (n("pass_int")) parts.push(`${n("pass_int")} INT`);
    if (n("rush_yd") >= 10 || n("rush_td")) parts.push(`${n("rush_yd")} rush yd${td("rush_td")}`);
    return parts.join(", ");
  }
  if (position === "RB") {
    const parts = [`${n("rush_att")} car, ${n("rush_yd")} yd${td("rush_td")}`];
    if (n("rec_tgt")) parts.push(`${n("rec")}/${n("rec_tgt")} rec, ${n("rec_yd")} yd${td("rec_td")}`);
    return parts.join("; ");
  }
  if (position === "WR" || position === "TE") {
    const parts = [`${n("rec")}/${n("rec_tgt")} rec, ${n("rec_yd")} yd${td("rec_td")}`];
    if (n("rush_att")) parts.push(`${n("rush_att")} car, ${n("rush_yd")} yd${td("rush_td")}`);
    return parts.join("; ");
  }
  if (position === "K") return `${n("fgm")}/${n("fga")} FG, ${n("xpm")} XP`;
  return "";
}

/** Week-by-week rows from week 1 up to (not including) `beforeWeek`, scored in the league's settings. */
export function gameRows(
  raw: Record<string, SleeperWeekEntry> | null | undefined,
  scoring: Record<string, number> | null | undefined,
  position: string,
  beforeWeek: number
): GameRow[] {
  const rows: GameRow[] = [];
  for (let w = 1; w < beforeWeek; w++) {
    const e = raw?.[String(w)] ?? null;
    const s = e?.stats ?? null;
    const played = !!s && (s.gp ?? 0) > 0;
    rows.push({
      week: w,
      opp: e?.opponent ?? null,
      played,
      points: played ? r1(statPoints(s!, scoring, position)) : null,
      snapPct: played && s!.tm_off_snp ? Math.round((100 * (s!.off_snp ?? 0)) / s!.tm_off_snp) / 100 : null,
      line: played ? boxScore(s!, position) : "",
      posRank: played && typeof s!.pos_rank_half_ppr === "number" ? s!.pos_rank_half_ppr : null,
    });
  }
  return rows;
}

/** Usage per game that matters at a position: QB pass attempts, RB carries + targets, WR/TE targets. */
function usage(s: Record<string, number>, position: string): number {
  if (position === "QB") return s.pass_att ?? 0;
  if (position === "RB") return (s.rush_att ?? 0) + (s.rec_tgt ?? 0);
  return s.rec_tgt ?? 0;
}
const USAGE_LABEL: Record<string, string> = { QB: "pass attempts", RB: "carries plus targets", WR: "targets", TE: "targets" };

export type WriteupFacts = {
  name: string;
  position: string;
  team: string | null;
  week: number;
  opponent: string | null;
  /** League-scored projection this week (0 if he's out); null with no game. */
  projection: number | null;
  floor: number | null;
  ceiling: number | null;
  boomPct: number | null;
  dudPct: number | null;
  gamesPlayed: number;
  seasonAvg: number | null;
  last3Avg: number | null;
  best: { week: number; points: number; opp: string | null } | null;
  snapSeason: number | null;
  snapLast3: number | null;
  usageSeason: number | null;
  usageLast3: number | null;
  usageLabel: string | null;
  /** Opponent's points allowed to his position vs league average (+0.15 = 15% more). */
  oppVsPos: number | null;
  /** Vegas implied points for his team. */
  teamTotal: number | null;
  /** Vegas implied points for the opponent (with teamTotal: game total and who's favored). */
  oppTeamTotal: number | null;
  /** Of his team's last 4 games, the weeks he didn't play. */
  missedRecently: number[];
  /** Teammates at his position on the injury report, with their depth-chart spot (1 = starter), e.g. a starter ahead of him who's out. */
  teammatesHurt: { name: string; status: string; depthOrder: number | null }[];
  injury: string | null;
  injuryStatus: string | null;
  depthOrder: number | null;
  depthStarter: string | null;
  depthBehindHim: string | null;
  /** Our model minus Sleeper's, when they differ by 2+ points. */
  modelGap: number | null;
};

const avg = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** Everything a write-up may use, from data the app already shows. */
export function writeupFacts(input: {
  profile: Pick<PlayerProfile, "id" | "name" | "position" | "team">;
  week: number;
  games: GameRow[];
  raw: Record<string, SleeperWeekEntry> | null | undefined;
  depth: DepthChartRow[];
  injury: InjuryInfo | null;
  thisWeek: {
    opponent: string | null;
    projection: number;
    floor?: number | null;
    ceiling?: number | null;
    boomPct?: number | null;
    dudPct?: number | null;
    oppVsPos?: number | null;
    teamTotal?: number | null;
    oppTeamTotal?: number | null;
    modelGap?: number | null;
  } | null;
}): WriteupFacts {
  const { profile, games, raw, depth, injury, thisWeek } = input;
  const played = games.filter((g) => g.played);
  const last3 = played.slice(-3);
  const pts = (gs: GameRow[]) => avg(gs.map((g) => g.points ?? 0));
  const snaps = (gs: GameRow[]) => avg(gs.flatMap((g) => (g.snapPct === null ? [] : [g.snapPct])));
  const use = (gs: GameRow[]) => avg(gs.map((g) => usage(raw?.[String(g.week)]?.stats ?? {}, profile.position)));
  const best = played.reduce<GameRow | null>((b, g) => (!b || (g.points ?? 0) > (b.points ?? 0) ? g : b), null);
  const me = depth.findIndex((d) => d.id === profile.id);
  const ranked = depth.filter((d) => d.depthOrder !== null);
  const myOrder = me >= 0 && depth[me].depthOrder !== null ? ranked.indexOf(depth[me]) + 1 : null;
  const round = (x: number | null, k = 1) => (x === null ? null : Math.round(x * 10 ** k) / 10 ** k);
  const skill = USAGE_LABEL[profile.position] ?? null;
  return {
    name: profile.name,
    position: profile.position,
    team: profile.team,
    week: input.week,
    opponent: thisWeek?.opponent ?? null,
    projection: thisWeek ? round(thisWeek.projection) : null,
    floor: round(thisWeek?.floor ?? null),
    ceiling: round(thisWeek?.ceiling ?? null),
    boomPct: round(thisWeek?.boomPct ?? null, 2),
    dudPct: round(thisWeek?.dudPct ?? null, 2),
    gamesPlayed: played.length,
    seasonAvg: round(pts(played)),
    last3Avg: played.length >= 4 ? round(pts(last3)) : null,
    best: best && best.points !== null ? { week: best.week, points: best.points, opp: best.opp } : null,
    snapSeason: round(snaps(played), 2),
    snapLast3: played.length >= 4 ? round(snaps(last3), 2) : null,
    usageSeason: skill ? round(use(played)) : null,
    usageLast3: skill && played.length >= 4 ? round(use(last3)) : null,
    usageLabel: skill,
    oppVsPos: round(thisWeek?.oppVsPos ?? null, 2),
    teamTotal: round(thisWeek?.teamTotal ?? null),
    oppTeamTotal: round(thisWeek?.oppTeamTotal ?? null),
    // Weeks he missed among the last four (a week with an opponent logged but no game played; byes have none).
    missedRecently: played.length ? games.slice(-4).filter((g) => !g.played && g.opp !== null).map((g) => g.week) : [],
    teammatesHurt: depth
      .filter((d) => d.id !== profile.id && d.injuryStatus && ["Out", "IR", "Doubtful", "Questionable", "PUP", "Sus"].includes(d.injuryStatus))
      
      .map((d) => ({ name: d.name, status: d.injuryStatus!, depthOrder: ranked.includes(d) ? ranked.indexOf(d) + 1 : null }))
      // Only teammates who matter to his role: the top three on the chart.
      .filter((t) => t.depthOrder !== null && t.depthOrder <= 3),
    injury: hasInjuryNews(injury) ? describeInjury(injury) : null,
    injuryStatus: injury?.status ?? null,
    depthOrder: myOrder,
    depthStarter: myOrder && myOrder > 1 ? ranked[0]?.name ?? null : null,
    depthBehindHim: myOrder === 1 ? ranked[1]?.name ?? null : null,
    modelGap: round(thisWeek?.modelGap ?? null),
  };
}

const POS_WORD: Record<string, string> = { QB: "quarterbacks", RB: "running backs", WR: "receivers", TE: "tight ends", K: "kickers", DEF: "defenses" };
const pctW = (x: number) => `${Math.round(x * 100)}%`;
const f1 = (x: number) => (Math.round(x * 10) / 10).toFixed(1);

/**
 * A plain write-up from the facts, used when there's no Claude-written one for
 * this week. Three or four short sentences: role and trend, matchup and range,
 * then health or depth-chart news if there is any.
 */
export function autoWriteup(f: WriteupFacts): string {
  const out: string[] = [];
  const first = f.name.split(" ")[0];
  const he = f.position === "DEF" ? "they" : "he";

  // 1. Role and recent form.
  if (f.gamesPlayed === 0) {
    out.push(`${f.name} hasn't logged a game yet this season.`);
  } else {
    let s = `${f.name} is averaging ${f1(f.seasonAvg ?? 0)} points over ${f.gamesPlayed} game${f.gamesPlayed === 1 ? "" : "s"}`;
    if (f.last3Avg !== null && f.seasonAvg !== null && Math.abs(f.last3Avg - f.seasonAvg) >= 2) {
      s += `, and ${f.last3Avg > f.seasonAvg ? "trending up" : "cooling off"} at ${f1(f.last3Avg)} over his last three`;
    }
    out.push(`${s}.`);
    const bits: string[] = [];
    if (f.snapSeason !== null && f.snapSeason > 0) {
      const moved = f.snapLast3 !== null && Math.abs(f.snapLast3 - f.snapSeason) >= 0.08;
      bits.push(
        moved
          ? `his snap share has gone from ${pctW(f.snapSeason)} on the season to ${pctW(f.snapLast3!)} lately`
          : `he's playing ${pctW(f.snapLast3 ?? f.snapSeason)} of the snaps`
      );
    }
    if (f.usageLabel && f.usageSeason !== null && f.usageSeason >= 1) {
      const u = f.usageLast3 ?? f.usageSeason;
      bits.push(`${f1(u)} ${f.usageLabel} a game${f.usageLast3 !== null ? " over the last three" : ""}`);
    }
    if (bits.length) out.push(`${bits.join(", with ").replace(/^./, (c) => c.toUpperCase())}.`);
  }

  // 2. This week.
  if (f.projection === null || !f.opponent) {
    out.push(`No game for ${f.team ?? "his team"} in week ${f.week}.`);
  } else if (f.projection === 0 && f.injuryStatus) {
    out.push(`${f.injuryStatus === "IR" ? "On IR" : `Listed ${f.injuryStatus}`}, so we have ${he === "he" ? "him" : "them"} at 0 this week.`);
  } else {
    const word = POS_WORD[f.position] ?? "his position";
    let s: string;
    if (f.oppVsPos !== null && Math.abs(f.oppVsPos) >= 0.08) {
      s = `Week ${f.week} vs ${f.opponent} is ${f.oppVsPos > 0 ? "a good" : "a tough"} matchup: they give up ${pctW(Math.abs(f.oppVsPos))} ${f.oppVsPos > 0 ? "more" : "fewer"} points than average to ${word}`;
    } else {
      s = `Week ${f.week} vs ${f.opponent} is about an average matchup for ${word}`;
    }
    if (f.teamTotal !== null && f.oppTeamTotal !== null) {
      const total = f.teamTotal + f.oppTeamTotal;
      const edge = f.teamTotal - f.oppTeamTotal;
      if (edge >= 6) s += `, with ${f.team} a big favorite`;
      else if (edge <= -6) s += `, with ${f.team} a big underdog${f.position === "RB" ? " (trailing teams run less)" : f.position === "WR" || f.position === "TE" ? " (trailing teams throw more)" : ""}`;
      if (total >= 48) s += `${edge >= 6 || edge <= -6 ? " in" : ", in"} one of the week's higher-scoring games (Vegas total ${Math.round(total)})`;
      else if (total <= 40) s += `${edge >= 6 || edge <= -6 ? " in" : ", in"} a low-scoring game by Vegas (total ${Math.round(total)})`;
    }
    out.push(`${s}.`);
    if (f.boomPct !== null && f.boomPct >= 0.3) out.push(`${he === "he" ? "He has" : "They have"} a ${pctW(f.boomPct)} shot at a top-12 week.`);
  }

  // 3. Health, then role news from the depth chart.
  const aheadOut = f.teammatesHurt.find((t) => t.depthOrder !== null && f.depthOrder !== null && t.depthOrder < f.depthOrder && ["Out", "IR", "Doubtful", "PUP", "Sus"].includes(t.status));
  if (f.injury && !(f.projection === 0 && f.injuryStatus)) {
    out.push(f.injury);
  } else if (f.missedRecently.length) {
    out.push(`He missed week${f.missedRecently.length > 1 ? "s" : ""} ${f.missedRecently.join(" and ")}, so keep an eye on his status.`);
  }
  if (aheadOut) {
    out.push(`With ${aheadOut.name} listed ${aheadOut.status}, more work could come ${he === "he" ? "his" : "their"} way.`);
  } else if (!f.injury && f.depthStarter && (f.position === "RB" || f.position === "QB" || f.position === "TE")) {
    out.push(`${first} is behind ${f.depthStarter} on the depth chart, so his value jumps if ${f.depthStarter.split(" ").slice(-1)[0]} misses time.`);
  }
  return out.join(" ");
}

/** Problems with a Claude-written note before it's published (scripts/write-player-notes.ts), or [] if it's fine. */
export function checkNote(text: string): string[] {
  const problems: string[] = [];
  const t = text.trim();
  if (!t) problems.push("empty");
  if (t.length > 600) problems.push("over 600 characters");
  const sentences = t.split(/(?<=[.!?])\s+/).filter(Boolean).length;
  if (sentences > 4) problems.push(`${sentences} sentences`);
  if (/\b\d+(\.\d+)?\s*(fantasy\s+)?(points|pts)\b/i.test(t)) problems.push("quotes a point total");
  if (/[*#`]|https?:\/\//.test(t)) problems.push("markdown or a link");
  return problems;
}

export type StoredWriteups = { season: number; week: number; players: Record<string, string> };

/** A notes file is usable only if it has this shape (it's fetched from GitHub at runtime). */
export function isStoredWriteups(x: unknown): x is StoredWriteups {
  const o = x as StoredWriteups;
  return !!o && typeof o.season === "number" && typeof o.week === "number" && !!o.players && typeof o.players === "object";
}

export type Writeup = { text: string; by: "claude" | "auto"; week: number };

/** This week's Claude-written write-up if there is one, else the auto one. */
export function pickWriteup(
  stored: StoredWriteups | null | undefined,
  season: number,
  week: number,
  id: string,
  facts: WriteupFacts
): Writeup {
  const text = stored && stored.season === season && stored.week === week ? stored.players[id] : undefined;
  return text ? { text, by: "claude", week } : { text: autoWriteup(facts), by: "auto", week };
}

/** What the pop-up shows (the API route's response). */
export type PlayerCardData = {
  id: string;
  name: string;
  position: string;
  team: string | null;
  number: string | null;
  age: number | null;
  yearsExp: number | null;
  college: string | null;
  injury: InjuryInfo | null;
  week: number;
  thisWeek: {
    opponent: string | null;
    projection: number;
    outlook: { line: number; overPct: number; boomAt: number | null; boomPct: number | null; dudUnder: number; dudPct: number; floor: number; ceiling: number } | null;
    /** Our model vs Sleeper when they differ by 2+ points (as the start/sit tag). */
    split: { gap: number; note: string } | null;
  } | null;
  games: GameRow[];
  seasonAvg: number | null;
  depth: { id: string; name: string; order: number | null; injuryStatus: string | null; isThis: boolean }[];
  writeup: Writeup;
  /** "Signal or noise?": expected vs actual and how much to believe (lib/signalNoise.ts). Explanation only; null when too early. */
  signal?: SignalNoise | null;
};
