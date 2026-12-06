// Our own public rankings (no Sleeper, ESPN or FantasyPros numbers in them): the weekly lists the "Projections" workflow
// writes into our-projections.json, and draft rankings from our season projections. Used by the public
// /expert-rankings page and its download feed, which is what we submit to FantasyPros' accuracy contest.
// Research behind them: docs/backtests/fantasypros-accuracy.md.
import type { OurProjectionFile, OurRankedPlayer } from "@fantasy-labs/engine";

export const RANK_POSITIONS = ["QB", "RB", "WR", "TE"] as const;
export type RankPosition = (typeof RANK_POSITIONS)[number];
export type RankView = "weekly" | "draft";

export type RankRow = {
  rank: number;
  name: string;
  team: string;
  pos: RankPosition;
  opp: string | null;
  /** Expected half-PPR points (week) or season points (draft). */
  points: number;
  /** Weekly only: chance he plays, 0-1. */
  play: number | null;
  note: string;
  /** Weekly only: Sleeper id, to apply live injury status. */
  sleeperId?: string | null;
};

export type RankList = {
  view: RankView; season: number; week: number | null; madeAt: string; pos: RankPosition; rows: RankRow[];
  /** Weekly only: when game-day inactives were last applied. */
  inactivesCheckedAt?: string | null;
};

// Deeper than FantasyPros' minimums (weekly 20 QB / 50 RB / 60 WR / 15 TE; draft pool 25 / 50 / 60 / 20).
export const DRAFT_DEPTH: Record<RankPosition, number> = { QB: 40, RB: 80, WR: 110, TE: 45 };

function weeklyNote(p: OurRankedPlayer): string {
  if (p.injury === "Out") return "Out";
  const parts: string[] = [];
  if (p.injury) parts.push(p.injury);
  if (p.play < 0.85 && p.injury !== "Out") parts.push(`${Math.round(p.play * 100)}% to play`);
  return parts.join(", ");
}

export function weeklyList(file: Pick<OurProjectionFile, "season" | "week">, pos: RankPosition): RankList | null {
  const r = file.week?.rankings;
  if (!r || !r[pos]) return null;
  return {
    view: "weekly", season: file.season, week: file.week!.week, madeAt: r.made_at, pos, inactivesCheckedAt: r.inactives_checked_at ?? null,
    rows: r[pos].map((p, i) => ({
      rank: i + 1, name: p.name, team: p.team, pos, opp: p.opp, points: p.xpts, play: p.play, note: weeklyNote(p), sleeperId: p.sleeper_id,
    })),
  };
}

export function draftList(file: Pick<OurProjectionFile, "season" | "generated_at" | "players">, pos: RankPosition): RankList {
  const rows = Object.values(file.players)
    .filter((p) => p.pos === pos)
    .sort((a, b) => b.season.half - a.season.half || a.name.localeCompare(b.name))
    .slice(0, DRAFT_DEPTH[pos])
    .map((p, i) => ({
      rank: i + 1, name: p.name, team: p.team, pos, opp: null, points: p.season.half, play: null,
      note: p.flags?.rookie ? "Rookie" : p.flags?.missed_last_season ? "Missed time last season" : "",
    }));
  return { view: "draft", season: file.season, week: null, madeAt: file.generated_at, pos, rows };
}

const clean = (s: string) => s.replace(/[\t\r\n]+/g, " ").trim();

/** Tab-delimited text, one player per line, best first: the plain feed FantasyPros asks for (they confirm the exact
 * columns when you sign up, so the header is kept simple and every field is plain text). */
export function toTsv(list: RankList): string {
  const head = ["Rank", "Player", "Team", "Pos", "Notes"];
  const lines = list.rows.map((r) => [String(r.rank), clean(r.name), r.team, r.pos, clean(r.note).slice(0, 140)].join("\t"));
  return [head.join("\t"), ...lines].join("\n") + "\n";
}

export function toCsv(list: RankList): string {
  const q = (s: string) => (/[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s);
  const head = ["Rank", "Player", "Team", "Pos", "Opp", "Points", "Notes"];
  const lines = list.rows.map((r) =>
    [String(r.rank), q(r.name), r.team, r.pos, r.opp ?? "", r.points.toFixed(1), q(r.note)].join(","));
  return [head.join(","), ...lines].join("\n") + "\n";
}

export function parsePos(v: string | null | undefined): RankPosition {
  const u = (v ?? "").toUpperCase();
  return (RANK_POSITIONS as readonly string[]).includes(u) ? (u as RankPosition) : "QB";
}

export function parseView(v: string | null | undefined): RankView {
  return v === "draft" ? "draft" : "weekly";
}

/** Statuses that mean he won't play (same set the app uses for lineups). */
export const LIVE_OUT = new Set(["Out", "IR", "Sus", "PUP", "NA", "DNR", "COV"]);

/**
 * Live game-day status: anyone now listed Out / IR / suspended gets 0 expected points and drops to the bottom of his
 * position. Done when the page or feed is read, so inactives show up minutes after teams post them (about 90 minutes
 * before kickoff) instead of waiting on a scheduled job. `status` maps Sleeper id -> injury status.
 */
export function applyLiveStatus(list: RankList, status: Map<string, string | null>, checkedAt: string): RankList {
  if (list.view !== "weekly" || status.size === 0) return list;
  const rows = list.rows.map((r) => {
    const s = r.sleeperId ? status.get(r.sleeperId) : null;
    return s && LIVE_OUT.has(s) && r.points > 0 ? { ...r, points: 0, play: 0, note: s === "Out" ? "Out" : `${s}: out` } : r;
  });
  rows.sort((a, b) => b.points - a.points || a.rank - b.rank);
  return { ...list, rows: rows.map((r, i) => ({ ...r, rank: i + 1 })), inactivesCheckedAt: checkedAt };
}
