// Draft-board flags and tiers.
//
// Flags: last-season usage and efficiency signals that pointed the same way in
// 5-6 of 6 seasons (2020-2025) when we checked which players beat or missed
// their draft price (docs/backtests/market-signals.md). Each one is small (about
// 0.5-2.5 points per game), and together they did NOT beat the draft price, so
// they never change a player's value or rank: they explain and break ties.
// Plus the two price fixes (docs/backtests/what-beats-adp.md).
//
// Tiers: groups of players at a position whose projections are close, split
// where there is a real drop-off to the next player.

import type { RoomPlayer } from "./draftRoom";

/** Last-season stats shipped per player in our-projections.json ("last"). Per-team-attempt stats stand in for per-route stats. */
export type LastSeasonStats = {
  season: number;
  /** Games he played, and weeks the season had (so far, once it has started; final week left out). */
  g_prev?: number;
  season_weeks?: number;
  ppg_prev?: number;
  pass_td_rate?: number;
  td_pg?: number;
  tgt_share?: number;
  fd_per_team_att?: number;
  yds_per_team_att?: number;
  tgt_per_team_att?: number;
  adot?: number;
};

export type PlayerFlags = { rookie?: boolean; missed_last_season?: boolean };

export type PlayerSignal = {
  key: string;
  /** Short chip text. */
  label: string;
  tone: "good" | "bad";
  /** One plain sentence: the number and the track record. */
  why: string;
};

type Band = "early" | "middle" | "late" | "deep";
const BANDS: Record<string, [number, number, number]> = { QB: [12, 24, 36], RB: [18, 42, 60], WR: [18, 42, 60], TE: [6, 18, 30] };
const BOARD_DEPTH = 180;

function bandOf(pos: string, posRank: number): Band {
  const b = BANDS[pos];
  if (!b) return "deep";
  return posRank <= b[0] ? "early" : posRank <= b[1] ? "middle" : posRank <= b[2] ? "late" : "deep";
}

const pct = (x: number) => `${Math.round(x * 1000) / 10}%`;
const one = (x: number) => (Math.round(x * 10) / 10).toFixed(1);
const two = (x: number) => (Math.round(x * 100) / 100).toFixed(2);

type Ctx = { pos: string; band: Band; last?: LastSeasonStats; teamValue: number; teammatesRb: number; passShare: number | null };
type Rule = {
  key: string;
  pos: string;
  bands: Band[];
  /** Value compared within the same position and draft range; null = no data. */
  stat: (c: Ctx) => number | null | undefined;
  /** Which third earns the flag. */
  third: "top" | "bottom";
  label: string;
  tone: "good" | "bad";
  why: (v: number) => string;
};

// Every rule here held in at least 5 of 6 seasons (docs/backtests/market-signals.md).
const RULES: Rule[] = [
  {
    key: "qb-td-rate", pos: "QB", bands: ["early"], stat: (c) => c.last?.pass_td_rate, third: "top", label: "TD rate likely to drop", tone: "bad",
    why: (v) => `Threw a TD on ${pct(v)} of passes last season. Early QBs with a TD rate this high scored about 1.3 pts/game below their draft price in 5 of 6 seasons.`,
  },
  {
    key: "rb-tds", pos: "RB", bands: ["middle"], stat: (c) => c.last?.td_pg, third: "top", label: "TDs likely to drop", tone: "bad",
    why: (v) => `Scored ${two(v)} TDs a game last season. Middle-round RBs with this many TDs fell short of their draft price in 6 of 6 seasons.`,
  },
  {
    key: "rb-crowded", pos: "RB", bands: ["middle"], stat: (c) => c.teammatesRb, third: "top", label: "Crowded backfield", tone: "bad",
    why: () => `Shares the backfield with other well-drafted backs. Middle-round RBs in crowded backfields scored about 1.9 pts/game below their price in 5 of 6 seasons.`,
  },
  {
    key: "wr-targets", pos: "WR", bands: ["early", "late"], stat: (c) => c.last?.tgt_share, third: "top", label: "Earns targets", tone: "good",
    why: (v) => `Drew ${pct(v)} of his team's targets last season. WRs in the top third for target share beat their draft price in 5 of 6 seasons.`,
  },
  {
    key: "wr-low-targets", pos: "WR", bands: ["late"], stat: (c) => c.last?.tgt_share, third: "bottom", label: "Low target share", tone: "bad",
    why: (v) => `Drew only ${pct(v)} of his team's targets last season. Late WRs with a low share did worse than those with a high one in 5 of 6 seasons.`,
  },
  {
    key: "wr-first-downs", pos: "WR", bands: ["early", "late"], stat: (c) => c.last?.fd_per_team_att, third: "top", label: "Moves the chains", tone: "good",
    why: (v) => `Caught a first down on ${pct(v)} of his team's pass attempts last season. WRs in the top third beat their draft price in 5 of 6 seasons.`,
  },
  {
    key: "wr-efficient", pos: "WR", bands: ["middle"], stat: (c) => c.last?.yds_per_team_att, third: "top", label: "Efficient yards", tone: "good",
    why: (v) => `${one(v)} receiving yards per team pass attempt last season. Middle-round WRs this efficient beat their draft price in 5 of 6 seasons.`,
  },
  {
    key: "wr-deep", pos: "WR", bands: ["early"], stat: (c) => c.last?.adot, third: "top", label: "Deep-threat role", tone: "bad",
    why: (v) => `Average target ${one(v)} yards downfield. Early WRs with the deepest targets scored about 1 pt/game below their draft price in 6 of 6 seasons.`,
  },
  {
    key: "wr-tds", pos: "WR", bands: ["early"], stat: (c) => c.last?.td_pg, third: "top", label: "TDs likely to drop", tone: "bad",
    why: (v) => `Scored ${two(v)} TDs a game last season. Early WRs with this many TDs fell short of their draft price in 5 of 6 seasons.`,
  },
  {
    key: "wr-crowded", pos: "WR", bands: ["late"], stat: (c) => c.teamValue, third: "top", label: "Crowded offense", tone: "bad",
    why: () => `Plays on an offense full of well-drafted players. Late WRs in these offenses scored about 1.8 pts/game below their price in 5 of 6 seasons.`,
  },
  {
    key: "te-proven", pos: "TE", bands: ["early", "middle", "late"], stat: (c) => c.last?.yds_per_team_att, third: "top", label: "Proven receiver", tone: "good",
    why: (v) => `${one(v)} receiving yards per team pass attempt last season. TEs in the top third beat their draft price in 6 of 6 seasons.`,
  },
  {
    key: "te-pass-offense", pos: "TE", bands: ["early"], stat: (c) => c.passShare, third: "top", label: "Pass-heavy offense", tone: "good",
    why: () => `His offense's value leans on its passing game. Early TEs in pass-heavy offenses scored about 2.5 pts/game above their price in 5 of 6 seasons.`,
  },
];

/** Thirds of a list: [low cut, high cut]. */
function thirds(values: number[]): [number, number] | null {
  if (values.length < 6) return null;
  const s = [...values].sort((a, b) => a - b);
  const q = (f: number) => s[Math.min(s.length - 1, Math.max(0, Math.round(f * (s.length - 1))))];
  return [q(1 / 3), q(2 / 3)];
}

/**
 * Flags for every player on a draft board (players in board order, best first).
 * `last` and `flags` are keyed by Sleeper player id.
 */
export function boardSignals(
  players: readonly RoomPlayer[],
  last: Record<string, LastSeasonStats | undefined>,
  flags: Record<string, PlayerFlags | undefined> = {},
  priceFixAfterPick = 84
): Map<string, PlayerSignal[]> {
  const top = players.slice(0, BOARD_DEPTH);
  const teamValue = new Map<string, number>();
  const teamRb = new Map<string, number>();
  const teamPass = new Map<string, number>();
  for (const p of top) {
    if (!p.team) continue;
    const v = Math.max(0, p.value);
    teamValue.set(p.team, (teamValue.get(p.team) ?? 0) + v);
    if (p.position === "RB") teamRb.set(p.team, (teamRb.get(p.team) ?? 0) + v);
    if (p.position === "QB" || p.position === "WR" || p.position === "TE") teamPass.set(p.team, (teamPass.get(p.team) ?? 0) + v);
  }
  const posCount = new Map<string, number>();
  const ctx = new Map<string, Ctx>();
  top.forEach((p) => {
    const pos = p.position ?? "?";
    const k = (posCount.get(pos) ?? 0) + 1;
    posCount.set(pos, k);
    const sid = p.sleeper_player_id ?? p.id;
    const team = p.team ?? "";
    const tv = teamValue.get(team) ?? 0;
    const own = Math.max(0, p.value);
    ctx.set(p.id, {
      pos,
      band: bandOf(pos, k),
      last: last[sid],
      teamValue: tv - own,
      teammatesRb: (teamRb.get(team) ?? 0) - (pos === "RB" ? own : 0),
      passShare: tv > 0 ? (teamPass.get(team) ?? 0) / tv : null,
    });
  });

  const out = new Map<string, PlayerSignal[]>();
  const add = (id: string, s: PlayerSignal) => out.set(id, [...(out.get(id) ?? []), s]);
  for (const rule of RULES) {
    const group = top.filter((p) => {
      const c = ctx.get(p.id)!;
      return c.pos === rule.pos && rule.bands.includes(c.band);
    });
    // Thirds are taken within each draft range separately, as in the backtest.
    for (const band of rule.bands) {
      const inBand = group.filter((p) => ctx.get(p.id)!.band === band);
      const vals = inBand.map((p) => rule.stat(ctx.get(p.id)!)).filter((v): v is number => typeof v === "number" && Number.isFinite(v));
      const cuts = thirds(vals);
      if (!cuts) continue;
      for (const p of inBand) {
        const v = rule.stat(ctx.get(p.id)!);
        if (typeof v !== "number" || !Number.isFinite(v)) continue;
        if (rule.third === "top" ? v > cuts[1] : v < cuts[0]) add(p.id, { key: rule.key, label: rule.label, tone: rule.tone, why: rule.why(v) });
      }
    }
  }
  // Price fixes: ADP has overpriced these groups (docs/backtests/what-beats-adp.md).
  players.forEach((p, i) => {
    const f = flags[p.sleeper_player_id ?? p.id];
    if (!f) return;
    if (f.missed_last_season)
      add(p.id, {
        key: "short-season", label: "Coming off a short season", tone: "bad",
        why: "Missed a big part of last season. Veterans like this scored about 18% below their draft price in 6 of 6 seasons, so the board trims his projection by 9%.",
      });
    if (f.rookie && i + 1 > priceFixAfterPick)
      add(p.id, {
        key: "late-rookie", label: "Late-round rookie", tone: "bad",
        why: "Rookies drafted after round 7 scored about 5% below their draft price in 5 of 6 seasons, so the board trims his projection by 2.5%.",
      });
  });
  return out;
}

const TIER_SIZE: Record<string, number> = { QB: 30, RB: 60, WR: 72, TE: 30, K: 20, DEF: 20 };

/**
 * Tier number (1 = best) for each player within his position, from projected
 * points per game: a new tier starts where the drop to the next player is well
 * above the usual gap at that position, or after 12 players without one.
 */
export function boardTiers(players: readonly Pick<RoomPlayer, "id" | "position" | "weekly">[]): Map<string, number> {
  const byPos = new Map<string, Pick<RoomPlayer, "id" | "position" | "weekly">[]>();
  for (const p of players) {
    const pos = p.position ?? "?";
    byPos.set(pos, [...(byPos.get(pos) ?? []), p]);
  }
  const tiers = new Map<string, number>();
  for (const [pos, list] of byPos) {
    const sorted = [...list].sort((a, b) => b.weekly - a.weekly).slice(0, TIER_SIZE[pos] ?? 30);
    const gaps = sorted.slice(1).map((p, i) => sorted[i].weekly - p.weekly);
    const avg = gaps.length ? gaps.reduce((a, b) => a + b, 0) / gaps.length : 0;
    let tier = 1;
    let inTier = 0;
    sorted.forEach((p, i) => {
      if (i > 0) {
        const gap = gaps[i - 1];
        if ((gap > Math.max(0.3, 1.75 * avg) && inTier >= 2) || inTier >= 12) {
          tier += 1;
          inTier = 0;
        }
      }
      tiers.set(p.id, tier);
      inTier += 1;
    });
  }
  return tiers;
}
