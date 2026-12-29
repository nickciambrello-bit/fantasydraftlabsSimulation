// Breakout shortlist: mid-round players who fit the profile of the ones who
// finished top 12 at their position after being drafted outside it.
// Research: docs/backtests/steals-and-busts.md ("the next Bucky / Golden"
// sections). Display and note-taking only: the profile cost points as a price
// bump in the draft replay, so it never changes rankings. Use it to break ties.

export type BreakoutCandidate = {
  id: string;
  name: string;
  position: string;
  team: string | null;
  /** Rank among his position by ADP (RB14 = 14). */
  positionAdp: number;
  adp: number;
  /** NFL seasons played before this one (0 = rookie). */
  yearsExp: number | null;
  /** 1 = listed starter on his team's depth chart. */
  depthOrder: number | null;
  /** NFL draft round (null = undrafted or unknown). */
  nflRound: number | null;
  newTeam: boolean;
  /** Games played last season, when known. */
  gamesLastSeason: number | null;
};

export type BreakoutTier = "young-starter-1st" | "young-starter" | "starter" | "other";

export type BreakoutRow = BreakoutCandidate & {
  tier: BreakoutTier;
  /** Historical top-12 rate for his tier (2020-2026), or null when there's no fit. */
  hitRate: number | null;
  good: string[];
  flags: string[];
};

/** Who counts: drafted outside the top 12 at his position (RB/WR 13th-48th, TE 13th-24th). */
export const BREAKOUT_RANGE: Record<string, [number, number]> = { RB: [13, 48], WR: [13, 48], TE: [13, 24] };

/** Top-12 finish rates, 2020-2026 (players at the same price averaged 17-18%; everyone in range 15%). */
export const BREAKOUT_TRACK_RECORD = {
  everyone: { rate: 0.15, n: 588 },
  "young-starter-1st": { rate: 0.28, n: 32, sameprice: 0.17, seasonsBetter: "5 of 7" },
  "young-starter": { rate: 0.21, n: 99, sameprice: 0.17, seasonsBetter: "5 of 7" },
  starter: { rate: 0.23, n: 234, sameprice: 0.18, seasonsBetter: "7 of 7", note: "depth-chart starter, not on a new team, didn't miss 8+ games" },
  youngBackup: { rate: 0.08, n: 145, sameprice: 0.11, seasonsBetter: "2 of 7" },
  redFlag: { rate: 0.09, n: 143, sameprice: 0.14, seasonsBetter: "2 of 7" },
  byPrice: [
    { range: "13th-24th at position", rate: 0.23 },
    { range: "25th-36th", rate: 0.125 },
    { range: "37th-48th", rate: 0.05 },
  ],
} as const;

/** Every player in his first 3 seasons who was the depth-chart starter and drafted outside the top 12, 2024-2026. */
export const BREAKOUT_EXAMPLES: { season: number; hits: string[]; misses: string[] }[] = [
  {
    season: 2026,
    hits: ["Tetairoa McMillan (WR16 to WR6)", "Bucky Irving (RB21 to RB9)"],
    misses: ["Jeremiyah Love", "Ladd McConkey", "Cam Skattebo", "Emeka Egbuka", "Quinshon Judkins", "Jadarian Price", "Bhayshul Tuten (RB16)", "Rome Odunze (WR19)", "Carnell Tate (WR22)", "Marvin Harrison Jr.", "Brian Thomas Jr.", "MarShawn Lloyd", "Jacory Croskey-Merritt"],
  },
  {
    season: 2025,
    hits: ["Jaxon Smith-Njigba (WR14 to WR1)", "Tetairoa McMillan (WR23 to WR12)"],
    misses: ["Dalton Kincaid", "Omarion Hampton", "Marvin Harrison Jr.", "Brenton Strange", "Mason Taylor", "Xavier Worthy", "Zay Flowers (WR13)", "Tyrone Tracy Jr.", "Jayden Reed"],
  },
  {
    season: 2024,
    hits: ["James Cook (RB14 to RB9)", "Malik Nabers (WR22 to WR12)"],
    misses: ["Kenneth Walker III", "Luke Musgrave", "Zamir White", "Chig Okonkwo", "Zay Flowers (WR15)", "Brian Robinson Jr.", "Jayden Reed (WR18)", "Jerome Ford"],
  },
];

export function inBreakoutRange(position: string, positionAdp: number): boolean {
  const r = BREAKOUT_RANGE[position];
  return Boolean(r) && positionAdp >= r[0] && positionAdp <= r[1];
}

export function classifyBreakout(c: BreakoutCandidate): BreakoutRow {
  const young = c.yearsExp !== null && c.yearsExp <= 2;
  const starter = c.depthOrder === 1;
  const firstRound = c.nflRound === 1;
  const shortSeason = c.yearsExp !== null && c.yearsExp > 0 && c.gamesLastSeason !== null && c.gamesLastSeason < 10;
  const vetNewTeam = c.newTeam && (c.yearsExp ?? 0) > 0;
  const good: string[] = [];
  const flags: string[] = [];
  if (starter) good.push("depth-chart starter");
  if (young) good.push(c.yearsExp === 0 ? "rookie" : `year ${c.yearsExp! + 1}`);
  if (firstRound && young) good.push("NFL 1st-round pick");
  if (!starter) flags.push(c.depthOrder ? `#${c.depthOrder} on depth chart` : "not listed as starter");
  if (vetNewTeam) flags.push("new team");
  if (shortSeason) flags.push(`played ${c.gamesLastSeason} games last year`);
  let tier: BreakoutTier = "other";
  if (starter && young && firstRound) tier = "young-starter-1st";
  else if (starter && young) tier = "young-starter";
  else if (starter && !vetNewTeam && !shortSeason) tier = "starter";
  let hitRate: number | null = null;
  if (tier !== "other") hitRate = BREAKOUT_TRACK_RECORD[tier].rate;
  else if (young && !starter) hitRate = BREAKOUT_TRACK_RECORD.youngBackup.rate;
  else if (vetNewTeam || shortSeason) hitRate = BREAKOUT_TRACK_RECORD.redFlag.rate;
  return { ...c, tier, hitRate, good, flags };
}

const TIER_ORDER: Record<BreakoutTier, number> = { "young-starter-1st": 0, "young-starter": 1, starter: 2, other: 3 };

/** Players in the breakout range, best profile first, then by ADP. */
export function breakoutShortlist(candidates: readonly BreakoutCandidate[]): BreakoutRow[] {
  return candidates
    .filter((c) => inBreakoutRange(c.position, c.positionAdp))
    .map(classifyBreakout)
    .sort((a, b) => TIER_ORDER[a.tier] - TIER_ORDER[b.tier] || a.adp - b.adp);
}

/** How many picks early a target may be taken: "reach only a few picks" (steals/busts research). */
export const TARGET_REACH_LIMIT = 8;

export type TargetAlert = {
  id: string;
  /** The id he was starred under (Sleeper id when there is one). */
  targetId: string;
  name: string;
  position: string | null;
  /** His spot on the draft board (value rank, about his ADP). */
  rank: number;
  /** Picks early you'd be taking him at the decision pick (0 or less = at or past his board spot). */
  reach: number;
  /** Chance he's still there at the pick after the decision pick (null = no later pick, or not worked out yet). */
  lasts: number | null;
  /** take-now: on the clock and he likely won't last. can-wait: on the clock and he likely lasts. watch: not your pick yet. */
  verdict: "take-now" | "can-wait" | "watch";
};

/**
 * Starred breakout targets that have come into range of a pick: on the board by `decisionPick`
 * plus TARGET_REACH_LIMIT. `lasts` is the chance each one survives to your pick after that one
 * (on the clock) or to your next pick (not on the clock). Display only: it never changes the pick advice.
 */
export function targetAlerts(input: {
  available: readonly { id: string; name: string; position: string | null; rank: number; sleeper_player_id?: string | null }[];
  targetIds: ReadonlySet<string>;
  decisionPick: number;
  onClock: boolean;
  hasLaterPick: boolean;
  lasts: ReadonlyMap<string, number> | null;
  reachLimit?: number;
}): TargetAlert[] {
  const limit = input.reachLimit ?? TARGET_REACH_LIMIT;
  const out: TargetAlert[] = [];
  for (const p of input.available) {
    const targetId = input.targetIds.has(p.sleeper_player_id ?? p.id) ? p.sleeper_player_id ?? p.id : p.id;
    if (!input.targetIds.has(targetId)) continue;
    const reach = p.rank - input.decisionPick;
    if (reach > limit) continue;
    const lasts = !input.hasLaterPick ? 0 : input.lasts ? input.lasts.get(p.id) ?? 0 : null;
    const verdict = !input.onClock ? "watch" : lasts !== null && lasts >= 0.5 ? "can-wait" : "take-now";
    out.push({ id: p.id, targetId, name: p.name, position: p.position, rank: p.rank, reach, lasts, verdict });
  }
  return out.sort((a, b) => a.rank - b.rank);
}
