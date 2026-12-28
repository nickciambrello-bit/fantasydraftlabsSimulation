// Last draft's steals and busts: every drafted player's ADP rank next to where
// he really finished, so draft prep starts from what happened last season.
//
// "Finished" is the hindsight re-draft order: points over a replacement-level
// player at his position (the best player left after every team's starters),
// ranked across positions, so a QB and a WR can sit on one list the way ADP
// does. Display only: nothing here changes a ranking or a recommendation.
// Research and the patterns behind DRAFT_LESSONS: docs/backtests/steals-and-busts.md.

export type ReviewPick = {
  playerId: string;
  name: string;
  position: string;
  pickNo: number;
  round: number;
  keeper: boolean;
  /** Who drafted him (team name). */
  team: string;
  rookie?: boolean;
};

export type ReviewPlayer = { position: string; points: number; games: number };

export type LineupCounts = { QB: number; RB: number; WR: number; TE: number; FLEX: number; K: number; DEF: number };

export type ReviewInput = {
  picks: readonly ReviewPick[];
  /** Sleeper ADP (lower = earlier) for every player that had one. */
  adp: Readonly<Record<string, number>>;
  /** Season points and games played for every player, drafted or not. */
  players: Readonly<Record<string, ReviewPlayer>>;
  teams: number;
  lineup: LineupCounts;
  /** NFL weeks counted (one of them is a bye). */
  weeks: number;
  /** Spots better / worse than ADP to count as a steal / bust (default 12). */
  threshold?: number;
};

export type ReviewRow = {
  playerId: string;
  name: string;
  position: string;
  team: string;
  pickNo: number;
  round: number;
  keeper: boolean;
  rookie: boolean;
  adpRank: number;
  /** Overall finish (hindsight re-draft order); FINISH_CAP means "outside the top 250". */
  finishRank: number;
  /** Rank among his position by points (RB2 = 2). */
  positionFinish: number;
  /** ADP rank minus finish rank: positive = beat his ADP. */
  spots: number;
  points: number;
  games: number;
  missedGames: number;
  /** Plain reasons worth knowing (missed games, keeper, rookie). */
  notes: string[];
};

export type DraftReview = {
  threshold: number;
  /** QB/RB/WR/TE only. */
  steals: ReviewRow[];
  busts: ReviewRow[];
  inLine: number;
  /** Share of busts who missed 4+ games. */
  bustsHurtShare: number;
  /** Steals and players drafted per round band (rounds 1-3, 4-7, 8-12, 13+). */
  byRound: { band: string; drafted: number; steals: number; busts: number }[];
  /** The best players nobody drafted (waiver finds). */
  undrafted: { playerId: string; position: string; finishRank: number; points: number }[];
};

export const FINISH_CAP = 250;
const HURT_MISSED = 4;
const FLEX_POS = new Set(["RB", "WR", "TE"]);
const BANDS: [string, number, number][] = [["1-3", 1, 3], ["4-7", 4, 7], ["8-12", 8, 12], ["13+", 13, 99]];

/** Starters per position from Sleeper roster_positions (super flex counts as a QB slot). */
export function lineupFromRosterPositions(rp: readonly string[]): LineupCounts {
  const c: LineupCounts = { QB: 0, RB: 0, WR: 0, TE: 0, FLEX: 0, K: 0, DEF: 0 };
  for (const s of rp) {
    if (s === "SUPER_FLEX") c.QB += 1;
    else if (s.includes("FLEX")) c.FLEX += 1;
    else if (s in c) c[s as keyof LineupCounts] += 1;
  }
  return c;
}

/** Points over replacement and the overall finish rank for every player. */
export function finishRanks(players: Readonly<Record<string, ReviewPlayer>>, teams: number, lineup: LineupCounts) {
  const ids = Object.keys(players);
  const byPos = new Map<string, string[]>();
  for (const id of ids) {
    const p = players[id];
    if (!byPos.has(p.position)) byPos.set(p.position, []);
    byPos.get(p.position)!.push(id);
  }
  for (const list of byPos.values()) list.sort((a, b) => players[b].points - players[a].points);
  const starters = new Set<string>();
  for (const pos of ["QB", "RB", "WR", "TE", "K", "DEF"] as const) {
    for (const id of (byPos.get(pos) ?? []).slice(0, teams * lineup[pos])) starters.add(id);
  }
  ids
    .filter((id) => FLEX_POS.has(players[id].position) && !starters.has(id))
    .sort((a, b) => players[b].points - players[a].points)
    .slice(0, teams * lineup.FLEX)
    .forEach((id) => starters.add(id));
  const replacement: Record<string, number> = {};
  for (const [pos, list] of byPos) {
    const next = list.filter((id) => !starters.has(id)).slice(0, 3);
    replacement[pos] = next.length ? next.reduce((s, id) => s + players[id].points, 0) / next.length : 0;
  }
  const vor = (id: string) => players[id].points - (replacement[players[id].position] ?? 0);
  const overall = new Map<string, number>();
  [...ids].sort((a, b) => vor(b) - vor(a)).forEach((id, i) => overall.set(id, i + 1));
  const positional = new Map<string, number>();
  for (const list of byPos.values()) list.forEach((id, i) => positional.set(id, i + 1));
  return { overall, positional };
}

export function reviewDraft(input: ReviewInput): DraftReview {
  const threshold = input.threshold ?? 12;
  const { overall, positional } = finishRanks(input.players, input.teams, input.lineup);
  const adpRank = new Map<string, number>();
  Object.entries(input.adp)
    .filter(([id, a]) => a < 999 && input.players[id]?.position !== undefined)
    .sort((a, b) => a[1] - b[1])
    .forEach(([id], i) => adpRank.set(id, i + 1));
  const cap = (n: number) => Math.min(FINISH_CAP, n);
  const rows: ReviewRow[] = [];
  for (const p of input.picks) {
    const ar = adpRank.get(p.playerId);
    if (ar === undefined) continue; // no ADP: nothing to beat
    const stat = input.players[p.playerId] ?? { position: p.position, points: 0, games: 0 };
    const finish = cap(overall.get(p.playerId) ?? FINISH_CAP);
    const missedGames = Math.max(0, input.weeks - 1 - stat.games);
    const notes: string[] = [];
    if (missedGames >= HURT_MISSED) notes.push(`missed ${missedGames} games`);
    if (p.keeper) notes.push("keeper");
    if (p.rookie) notes.push("rookie");
    rows.push({
      playerId: p.playerId,
      name: p.name,
      position: p.position,
      team: p.team,
      pickNo: p.pickNo,
      round: p.round,
      keeper: p.keeper,
      rookie: Boolean(p.rookie),
      adpRank: ar,
      finishRank: finish,
      positionFinish: positional.get(p.playerId) ?? 999,
      spots: cap(ar) - finish,
      points: Math.round(stat.points * 10) / 10,
      games: stat.games,
      missedGames,
      notes,
    });
  }
  // Kickers and defenses are left out: they go in the last rounds and their
  // points over replacement are squeezed, so they "beat ADP" by default.
  const skill = (r: ReviewRow) => FLEX_POS.has(r.position) || r.position === "QB";
  const steals = rows.filter((r) => skill(r) && r.spots >= threshold).sort((a, b) => b.spots - a.spots);
  const busts = rows.filter((r) => skill(r) && r.spots <= -threshold).sort((a, b) => a.spots - b.spots);
  const skillBusts = busts;
  const drafted = new Set(input.picks.map((p) => p.playerId));
  const undrafted = [...overall.entries()]
    .filter(([id]) => !drafted.has(id) && (FLEX_POS.has(input.players[id].position) || input.players[id].position === "QB"))
    .sort((a, b) => a[1] - b[1])
    .slice(0, 8)
    .map(([id, rank]) => ({ playerId: id, position: input.players[id].position, finishRank: rank, points: Math.round(input.players[id].points * 10) / 10 }));
  return {
    threshold,
    steals,
    busts,
    inLine: rows.filter(skill).length - steals.length - busts.length,
    bustsHurtShare: skillBusts.length ? skillBusts.filter((r) => r.missedGames >= HURT_MISSED).length / skillBusts.length : 0,
    byRound: BANDS.map(([band, lo, hi]) => {
      const inBand = (r: ReviewRow) => r.round >= lo && r.round <= hi && skill(r);
      return { band, drafted: rows.filter(inBand).length, steals: steals.filter(inBand).length, busts: busts.filter(inBand).length };
    }),
    undrafted,
  };
}

/**
 * What 7 seasons of steals and busts say (2020-2026, Sleeper ADP top 192,
 * QB/RB/WR/TE), and what the app does with each. Re-tested in a replay of
 * 10,684 real teams from 5,330 Sleeper drafts (2022-2026). Numbers are rounded.
 */
export const DRAFT_LESSONS: { finding: string; record: string; inApp: string }[] = [
  {
    finding: "Most busts are injuries. About half of all busts (and 6 in 10 in JandO's 2026 draft) missed 4+ games; only 3% of steals did.",
    record: "Every season, 2020-2026.",
    inApp: "Can't be drafted around directly. Depth at RB and WR is the cover; the plan already fills every lineup spot.",
  },
  {
    finding: "Players coming off a season of under 10 games score about 26 points below their ADP price.",
    record: "7 of 7 seasons, including 2026 (-21), which wasn't used to set the fix.",
    inApp: "Already priced down on the draft board (half-strength fix). It beat plain ADP + lineup need by about 6 points a team in 2026.",
  },
  {
    finding: "Steals almost never come from rounds 1-3 (about 1 in 11) and are most common in rounds 4-12 (about 3 in 10).",
    record: "Every season. Early picks can only bust or hold.",
    inApp: "Early rounds: take the safe ADP value. The upside lives in the middle rounds, where the plan already takes players who fall.",
  },
  {
    finding: "2026's patterns that did NOT repeat: old veterans beating ADP (Dak, Kelce, Kittle, Aaron Jones), late QBs (Purdy, Mahomes), and early-round rookies busting (Love, Price).",
    record: "Each one flips sign from season to season, so it's luck of the year.",
    inApp: "Not used. Don't chase last year's surprise type of player.",
  },
  {
    finding: "Two ideas looked real on paper but lost in the draft replay: boosting players whose last-season pace beat their price, and docking players who missed some time two seasons running.",
    record: "Held 6-7 of 7 seasons on price, but cost 2-5 points a team in the replay.",
    inApp: "Not used.",
  },
];
