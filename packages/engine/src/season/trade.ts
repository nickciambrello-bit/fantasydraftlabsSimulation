// Trade calculator: what a player trade does to each team's rest of season.
//
// Simulates the remaining regular-season weeks on the league's real schedule
// and then the playoff bracket, week by week, with every player's game drawn
// the same way start/sit draws it (projection x a real game-to-expectation
// ratio). Each team starts its best projected lineup every week. The trade is
// judged by comparing the same simulated seasons with and without it (common
// random numbers): a player's k-th draw for a week is identical in both, so
// the difference is the trade, not noise.

import { playerWeekScores, type WeeklyPlayer } from "./matchup";
import { bestProjectedLineup } from "./matchup";
import { createRng } from "../rng";
import type { PlayerRef } from "./waivers";

export type LeagueTeam = {
  id: string;
  players: PlayerRef[];
  wins: number;
  losses: number;
  ties: number;
  pointsFor: number;
  /** Division number (Sleeper settings.division); 0 or absent = no divisions. */
  division?: number;
};

export type SimWeek = {
  week: number;
  /** Every player's projection that week (absent = 0). */
  projections: Map<string, number>;
  /** Regular-season pairings by team id; leave empty for playoff weeks. */
  matchups: [string, string][];
};

/**
 * How next year's draft order is set (before any lottery), first pick first:
 * - "reverse": teams that missed the playoffs from worst record to best, then
 *   playoff teams from first eliminated to champion (champion picks last).
 * - "loser-bracket" (JandO): the bottom four play a loser bracket; the loser
 *   of the last-place game picks last, its winner picks first, then everyone
 *   else from worst finish to best, with the champion 11th of 12.
 * - "standings": reverse regular-season standings only; playoff results don't matter.
 * - "points": fewest points scored in the regular season picks first (no reason to tank).
 * - "consolation": teams that missed the playoffs play their own bracket in the
 *   playoff weeks; its winner picks first, then "reverse" for everyone else.
 * - "random": a random draw every year.
 */
export type DraftOrderRule = "reverse" | "loser-bracket" | "standings" | "points" | "consolation" | "random";

export type RestOfSeasonOptions = {
  slots: readonly string[];
  playoffTeams: number;
  /** Regular-season weeks (with matchups) still to play, then playoff weeks in order. */
  regularWeeks: SimWeek[];
  playoffWeeks: SimWeek[];
  sims?: number;
  seed?: number | string;
  /** How next year's draft order is set; see DraftOrderRule. Default "reverse". */
  draftOrder?: DraftOrderRule;
  /**
   * Sleeper's "vs league median" game: every regular-season week each team
   * also plays the league median, so the top half of scorers get an extra win.
   */
  medianGame?: boolean;
  /**
   * Optional lottery on top of the order: lottery[r][s] = chance the team
   * with the r-th best odds (0 = best) ends up with draft slot s (0 = first).
   * See royalRumbleLottery.
   */
  lottery?: number[][];
  /**
   * How many of the last playoff seeds go to the most points scored among the
   * teams that didn't make it on record (JandO: 7 by record, the 8th by points).
   */
  pointsSeeds?: number;
  /**
   * Division winners among the seeds decided by record: "off" = no edge,
   * "top7" = guaranteed a seed by record (then seeded by record),
   * "top3" = the division winners take the top seeds (JandO).
   */
  divisionWinners?: "off" | "top7" | "top3";
  /**
   * A team id to track playoff meetings for: each outlook then carries
   * meetFocusPct, the chance it plays this team in each playoff round. Read-only
   * bookkeeping; it doesn't change any other number.
   */
  focusTeam?: string;
};

export type TeamOutlook = {
  id: string;
  playoffPct: number;
  champPct: number;
  meanWins: number;
  /** Projected starting-lineup points over every remaining week (regular + playoffs). */
  starterPoints: number;
  /** Projected starting-lineup points in the playoff weeks only. */
  playoffStarterPoints: number;
  /** Chance of each draft slot next year; index 0 = first pick. */
  slotOdds: number[];
  /** With options.focusTeam: chance (%) this team plays the focus team in playoff round r (index 0 = first round). */
  meetFocusPct?: number[];
};

type Columns = Map<string, Float64Array>;

function teamWeekScores(team: PlayerRef[], week: SimWeek, slots: readonly string[], sims: number, seed: number | string, cols: Columns) {
  const players: WeeklyPlayer[] = team.map((p) => ({ id: p.id, position: p.position, projection: week.projections.get(p.id) ?? 0 }));
  const lineup = bestProjectedLineup(players, slots);
  const out = new Float64Array(sims);
  let projected = 0;
  for (const s of lineup) {
    if (!s.player || s.player.projection <= 0) continue;
    projected += s.player.projection;
    const key = `${week.week}|${s.player.id}`;
    let c = cols.get(key);
    if (!c) cols.set(key, (c = playerWeekScores(s.player, sims, `${seed}|w${week.week}`)));
    for (let k = 0; k < sims; k++) out[k] += c[k];
  }
  return { scores: out, projected };
}

/** Simulates the rest of the season for every team. Pass `columns` to share draws across scenarios. */
export function simulateRestOfSeason(teams: LeagueTeam[], options: RestOfSeasonOptions, columns: Columns = new Map()): TeamOutlook[] {
  const sims = options.sims ?? 2000;
  const seed = options.seed ?? 1;
  const n = teams.length;
  const index = new Map(teams.map((t, i) => [t.id, i]));
  const divisions = [...new Set(teams.map((t) => t.division ?? 0).filter((d) => d > 0))];

  const score = (week: SimWeek) =>
    teams.map((t) => teamWeekScores(t.players, week, options.slots, sims, seed, columns));
  const regular = options.regularWeeks.map(score);
  const playoff = options.playoffWeeks.map(score);

  const playoffs = new Float64Array(n);
  const titles = new Float64Array(n);
  const winsTotal = new Float64Array(n);
  const wins = new Float64Array(n);
  const points = new Float64Array(n);
  const order = teams.map((_, i) => i);
  const slotCounts = teams.map(() => new Float64Array(n));
  const focus = options.focusTeam !== undefined ? index.get(options.focusTeam) : undefined;
  const roundsTotal = Math.max(1, Math.ceil(Math.log2(Math.max(2, Math.min(options.playoffTeams, n)))));
  const meetCounts = teams.map(() => new Float64Array(roundsTotal));
  const weekScore = (r: number, i: number, k: number) => {
    const s = playoff[Math.min(r, playoff.length - 1)];
    return s ? s[i].scores[k] : 0;
  };

  const drawRng = options.draftOrder === "random" ? createRng(`${seed}|draft-order`) : null;
  const byScore = teams.map((_, i) => i);

  for (let k = 0; k < sims; k++) {
    for (let i = 0; i < n; i++) {
      wins[i] = teams[i].wins + teams[i].ties / 2;
      points[i] = teams[i].pointsFor;
    }
    options.regularWeeks.forEach((week, w) => {
      const s = regular[w];
      for (let i = 0; i < n; i++) points[i] += s[i].scores[k];
      for (const [a, b] of week.matchups) {
        const ia = index.get(a), ib = index.get(b);
        if (ia === undefined || ib === undefined) continue;
        const sa = s[ia].scores[k], sb = s[ib].scores[k];
        if (sa > sb) wins[ia] += 1;
        else if (sb > sa) wins[ib] += 1;
        else { wins[ia] += 0.5; wins[ib] += 0.5; }
      }
      if (options.medianGame && n > 1) {
        // The top half of the week's scores beat the median; with an odd count the middle team gets nothing.
        byScore.sort((a, b) => s[b].scores[k] - s[a].scores[k]);
        for (let j = 0; j < Math.floor(n / 2); j++) wins[byScore[j]] += 1;
      }
    });
    for (let i = 0; i < n; i++) winsTotal[i] += wins[i];
    order.sort((a, b) => wins[b] - wins[a] || points[b] - points[a]);
    const recordOrder = [...order];
    const fieldSize = Math.min(options.playoffTeams, n);
    const byPoints = Math.min(fieldSize, Math.max(0, options.pointsSeeds ?? 0));
    const recordSeeds = fieldSize - byPoints;
    if (options.divisionWinners && options.divisionWinners !== "off" && divisions.length > 1) {
      // Same rule as the Playoffs tab: division winners first, then the best other records.
      const winners = divisions
        .map((d) => order.find((i) => teams[i].division === d))
        .filter((i): i is number => i !== undefined)
        .sort((a, b) => order.indexOf(a) - order.indexOf(b))
        .slice(0, recordSeeds);
      let top = [...winners, ...order.filter((i) => !winners.includes(i)).slice(0, recordSeeds - winners.length)];
      if (options.divisionWinners === "top7") top = top.sort((a, b) => order.indexOf(a) - order.indexOf(b));
      order.splice(0, n, ...top, ...order.filter((i) => !top.includes(i)));
    }
    if (byPoints > 0) {
      // The last seeds go to the most points among teams that missed on record.
      const byRecord = order.slice(0, recordSeeds);
      const wildcards = order.slice(recordSeeds).sort((a, b) => points[b] - points[a]).slice(0, byPoints);
      const rest = order.filter((i) => !byRecord.includes(i) && !wildcards.includes(i));
      order.splice(0, n, ...byRecord, ...wildcards, ...rest);
    }
    const seeds = order.slice(0, fieldSize);
    for (const i of seeds) playoffs[i] += 1;

    // Bracket: top seeds get byes up to the next power of two; reseed each round.
    // `out` collects playoff teams from first eliminated to champion.
    const out: number[] = [];
    let alive = [...seeds];
    const rounds = Math.max(1, Math.ceil(Math.log2(Math.max(2, seeds.length))));
    for (let r = 0; r < rounds && alive.length > 1; r++) {
      const s = playoff[Math.min(r, playoff.length - 1)];
      const size = 2 ** (rounds - r);
      const byes = Math.max(0, size - alive.length);
      const next = alive.slice(0, byes);
      const playing = alive.slice(byes);
      const losers: number[] = [];
      for (let m = 0; m < playing.length / 2; m++) {
        const hi = playing[m], lo = playing[playing.length - 1 - m];
        const sh = s ? s[hi].scores[k] : 0, sl = s ? s[lo].scores[k] : 0;
        if (focus !== undefined && r < roundsTotal) {
          if (hi === focus) meetCounts[lo][r] += 1;
          else if (lo === focus) meetCounts[hi][r] += 1;
        }
        next.push(sl > sh ? lo : hi);
        losers.push(sl > sh ? hi : lo);
      }
      // Within a round, worse seeds count as the worse finish.
      out.push(...losers.sort((a, b) => seeds.indexOf(b) - seeds.indexOf(a)));
      alive = next.sort((a, b) => seeds.indexOf(a) - seeds.indexOf(b));
    }
    if (alive.length) titles[alive[0]] += 1;
    out.push(...alive);

    // Next year's draft order, first pick first.
    const nonPlayoff = order.slice(seeds.length).reverse(); // worst first
    let draft: number[];
    if (options.draftOrder === "loser-bracket" && nonPlayoff.length >= 2) {
      let lastGame: [number, number];
      const rest = [...nonPlayoff];
      if (nonPlayoff.length >= 4) {
        // Round 1: worst vs 4th-worst, 2nd-worst vs 3rd-worst; the two losers play for last place.
        const [w1, w2, w3, w4] = nonPlayoff;
        const l1 = weekScore(0, w1, k) > weekScore(0, w4, k) ? w4 : w1;
        const l2 = weekScore(0, w2, k) > weekScore(0, w3, k) ? w3 : w2;
        lastGame = [l1, l2];
      } else {
        lastGame = [nonPlayoff[0], nonPlayoff[1]];
      }
      const round = nonPlayoff.length >= 4 ? 1 : 0;
      const [a, b] = lastGame;
      const loser = weekScore(round, a, k) > weekScore(round, b, k) ? b : a;
      const winner = loser === a ? b : a;
      draft = [winner, ...rest.filter((i) => i !== a && i !== b), ...out, loser];
    } else if (options.draftOrder === "standings") {
      draft = [...recordOrder].reverse();
    } else if (options.draftOrder === "points") {
      draft = teams.map((_, i) => i).sort((a, b) => points[a] - points[b] || wins[a] - wins[b]);
    } else if (options.draftOrder === "consolation" && nonPlayoff.length >= 2) {
      // Best non-playoff team is the consolation bracket's top seed.
      const winner = bracketWinner([...nonPlayoff].reverse(), (r, i) => weekScore(r, i, k));
      draft = [winner, ...nonPlayoff.filter((i) => i !== winner), ...out];
    } else if (options.draftOrder === "random" && drawRng) {
      draft = teams.map((_, i) => i);
      for (let i = draft.length - 1; i > 0; i--) {
        const j = Math.floor(drawRng.next() * (i + 1));
        [draft[i], draft[j]] = [draft[j], draft[i]];
      }
    } else {
      draft = [...nonPlayoff, ...out];
    }
    if (options.lottery) {
      draft.forEach((team, rank) => {
        const row = options.lottery![rank];
        if (row) for (let slot = 0; slot < n; slot++) slotCounts[team][slot] += row[slot] ?? 0;
      });
    } else {
      draft.forEach((team, slot) => (slotCounts[team][slot] += 1));
    }
  }

  return teams.map((t, i) => {
    const regularPts = regular.reduce((s, w) => s + w[i].projected, 0);
    const playoffPts = playoff.reduce((s, w) => s + w[i].projected, 0);
    return {
      id: t.id,
      playoffPct: (playoffs[i] / sims) * 100,
      champPct: (titles[i] / sims) * 100,
      meanWins: winsTotal[i] / sims,
      starterPoints: regularPts + playoffPts,
      playoffStarterPoints: playoffPts,
      slotOdds: Array.from(slotCounts[i], (c) => c / sims),
      ...(focus !== undefined ? { meetFocusPct: Array.from(meetCounts[i], (c) => (c / sims) * 100) } : {}),
    };
  });
}

/** Single-elimination bracket, best seed first, byes to the top seeds; round r uses score(r, team). */
function bracketWinner(seeds: number[], score: (round: number, team: number) => number): number {
  let alive = [...seeds];
  const rounds = Math.max(1, Math.ceil(Math.log2(Math.max(2, seeds.length))));
  for (let r = 0; r < rounds && alive.length > 1; r++) {
    const byes = Math.max(0, 2 ** (rounds - r) - alive.length);
    const next = alive.slice(0, byes);
    const playing = alive.slice(byes);
    for (let m = 0; m < playing.length / 2; m++) {
      const hi = playing[m], lo = playing[playing.length - 1 - m];
      next.push(score(r, lo) > score(r, hi) ? lo : hi);
    }
    alive = next.sort((a, b) => seeds.indexOf(a) - seeds.indexOf(b));
  }
  return alive[0];
}

export type Trade = { teamA: string; teamB: string; aGives: string[]; bGives: string[] };

export type TradeSide = { id: string; before: TeamOutlook; after: TeamOutlook };

export type TradeEvaluation = {
  a: TradeSide;
  b: TradeSide;
  /** Every team, before and after (trades move other teams' odds too). */
  league: TradeSide[];
};

/**
 * A roster limit for trades: when a team ends up with more than `size`
 * players, it drops its lowest-`valueOf` players (not ones it just received,
 * unless nothing else is left) until it fits.
 */
export type RosterLimit = { size: number; valueOf: (playerId: string) => number };

/** Moves the players and returns the new teams (after any drops the roster limit forces). */
export function applyTrade(teams: LeagueTeam[], trade: Trade, limit?: RosterLimit): LeagueTeam[] {
  return applyTradeWithDrops(teams, trade, limit).teams;
}

/** Like applyTrade, and also says who each team would have to drop. */
export function applyTradeWithDrops(teams: LeagueTeam[], trade: Trade, limit?: RosterLimit): { teams: LeagueTeam[]; dropped: Record<string, string[]> } {
  const a = teams.find((t) => t.id === trade.teamA);
  const b = teams.find((t) => t.id === trade.teamB);
  if (!a || !b) throw new Error("Both teams must be in the league.");
  const fromA = a.players.filter((p) => trade.aGives.includes(p.id));
  const fromB = b.players.filter((p) => trade.bGives.includes(p.id));
  const dropped: Record<string, string[]> = {};
  const fit = (team: LeagueTeam, received: PlayerRef[]): LeagueTeam => {
    if (!limit || team.players.length <= limit.size) return team;
    const incoming = new Set(received.map((p) => p.id));
    const order = [...team.players].sort((x, y) => Number(incoming.has(x.id)) - Number(incoming.has(y.id)) || limit.valueOf(x.id) - limit.valueOf(y.id));
    const out = new Set(order.slice(0, team.players.length - limit.size).map((p) => p.id));
    dropped[team.id] = [...out];
    return { ...team, players: team.players.filter((p) => !out.has(p.id)) };
  };
  const next = teams.map((t) =>
    t.id === a.id
      ? fit({ ...t, players: [...t.players.filter((p) => !trade.aGives.includes(p.id)), ...fromB] }, fromB)
      : t.id === b.id
        ? fit({ ...t, players: [...t.players.filter((p) => !trade.bGives.includes(p.id)), ...fromA] }, fromA)
        : t
  );
  return { teams: next, dropped };
}

/** Rest-of-season outlook for every team with and without the trade, on the same simulated seasons. */
export function evaluateTrade(teams: LeagueTeam[], trade: Trade, options: RestOfSeasonOptions, limit?: RosterLimit): TradeEvaluation {
  const columns: Columns = new Map();
  const before = simulateRestOfSeason(teams, options, columns);
  const after = simulateRestOfSeason(applyTrade(teams, trade, limit), options, columns);
  const league = teams.map((t, i) => ({ id: t.id, before: before[i], after: after[i] }));
  return {
    a: league.find((s) => s.id === trade.teamA)!,
    b: league.find((s) => s.id === trade.teamB)!,
    league,
  };
}

/** Projected starting-lineup points over these weeks (best projected lineup each week). */
export function lineupPoints(players: PlayerRef[], weeks: SimWeek[], slots: readonly string[]): number {
  let total = 0;
  for (const w of weeks) {
    const weekly = players.map((p) => ({ id: p.id, position: p.position, projection: w.projections.get(p.id) ?? 0 }));
    for (const s of bestProjectedLineup(weekly, slots)) total += s.player?.projection ?? 0;
  }
  return total;
}

// ---------------------------------------------------------------- draft picks

/**
 * What a draft pick is worth next season, by round: the average half-PPR
 * points above a replacement-level starter AT HIS POSITION (12-team, 1QB:
 * QB13, RB30, WR36, TE13 season totals, 2025) that players taken in that
 * round scored, 2018-2025 drafts (analog library). Busts count as 0. Raw
 * averages 96, 72, 52, 42, 32, 29, 19, 25, 15, 20, 15, 12, 8, 8, 8, 1,
 * smoothed to never rise with the round.
 */
export const PICK_VALUE_BY_ROUND = [96, 72, 52, 42, 33, 28, 24, 21, 18, 16, 14, 12, 9, 8, 7, 5];

/** Value at a fractional round position (1 = first round), interpolated; past the table it keeps shrinking. */
function curve(position: number): number {
  const t = PICK_VALUE_BY_ROUND;
  if (position <= 1) return t[0] * Math.exp(-0.3 * (position - 1));
  if (position >= t.length) return t[t.length - 1] * Math.exp(-0.3 * (position - t.length));
  const i = Math.floor(position) - 1;
  const f = position - Math.floor(position);
  return t[i] + (t[i + 1] - t[i]) * f;
}

/** Keepers come off the board first, so with K keepers per team a round-r pick gets roughly a round r+K player. */
export function pickValue(round: number, keepersPerTeam = 0): number {
  return curve(round + keepersPerTeam);
}

/** Value of the pick at `slot` (1 = first) in `round` of a snake draft with `teams` teams. */
export function slotPickValue(round: number, slot: number, teams: number, keepersPerTeam = 0): number {
  const inRound = round % 2 === 1 ? slot : teams + 1 - slot;
  // The middle of a round = that round's value; continuous across rounds.
  return curve(round + (inRound - (teams + 1) / 2) / teams + keepersPerTeam);
}

/** Expected value of a team's pick in `round`, given that team's draft slot odds. */
export function expectedPickValue(slotOdds: number[], round: number, keepersPerTeam = 0): number {
  return slotOdds.reduce((sum, p, i) => sum + p * slotPickValue(round, i + 1, slotOdds.length, keepersPerTeam), 0);
}

/**
 * Keeper value for next season: a kept player costs the pick in the round he
 * was drafted this year, so his worth is what he'd score above replacement
 * next season minus that pick's value. One keeper per team, so a team's
 * keeper value is its best surplus (players already kept once can't be kept).
 */
export function keeperSurplus(nextSeasonValue: number, costRoundPickValue: number): number {
  return Math.max(0, nextSeasonValue - costRoundPickValue);
}

/**
 * The going rate in the JandO league: next-season pick value given up per
 * point of this-season starter value gained, from its 2025 and 2026 deadline
 * trades (weeks 10-12; picks valued with pickValue, players by points above
 * replacement per game for the rest of the season). Ten trades, median 0.94,
 * pooled 0.81.
 */
export const DEFAULT_PICK_RATE = 0.85;

/**
 * The JandO draft lottery: a simulated Royal Rumble with the league's teams
 * plus `randoms` computer wrestlers. The team with the worst odds enters first
 * and the best odds enters last; the random wrestlers take random entry spots.
 * Model (an assumption, since the game's sim is a black box): all wrestlers
 * are equally strong, one wrestler enters per interval, after each entry an
 * elimination happens with probability `pace` (a uniformly random wrestler in
 * the ring), and once everyone is in, eliminations continue until one is
 * left. The winner picks first, the last one eliminated second, and so on,
 * counting league teams only. Returns lottery[r][s] for rank r (0 = best odds).
 */
export function royalRumbleLottery(teams = 12, randoms = 3, options: { rumbles?: number; pace?: number; seed?: number | string } = {}): number[][] {
  const rumbles = options.rumbles ?? 20000;
  const pace = options.pace ?? 0.85;
  const rng = createRng(options.seed ?? "rumble");
  const total = teams + randoms;
  const counts = Array.from({ length: teams }, () => new Float64Array(teams));
  for (let k = 0; k < rumbles; k++) {
    // Entry order: league teams from worst odds (rank teams-1) to best (rank 0); randoms slotted in at random.
    const entrants: number[] = [];
    for (let r = teams - 1; r >= 0; r--) entrants.push(r);
    for (let x = 0; x < randoms; x++) entrants.splice(Math.floor(rng.next() * (entrants.length + 1)), 0, -1 - x);
    const ring: number[] = [];
    const eliminated: number[] = [];
    const eliminate = () => {
      const i = Math.floor(rng.next() * ring.length);
      eliminated.push(ring[i]);
      ring.splice(i, 1);
    };
    for (let e = 0; e < total; e++) {
      ring.push(entrants[e]);
      if (ring.length > 1 && rng.next() < pace) eliminate();
    }
    while (ring.length > 1) eliminate();
    // Finish order, winner first; keep league teams only.
    const finish = [...ring, ...eliminated.reverse()].filter((w) => w >= 0);
    finish.forEach((rank, slot) => (counts[rank][slot] += 1));
  }
  return counts.map((row) => Array.from(row, (c) => c / rumbles));
}

/**
 * A draw-style draft lottery (NBA style) on top of the draft order: the first
 * `lotteryTeams` teams in the order (0 = all `teams`) go into the drawing,
 * `picks` slots are drawn for them one at a time without replacement (0 = all
 * of them), each team's chance set by `weights` (first in the order first;
 * empty = linear, the first team gets the most balls, e.g. 6-5-4-3-2-1), and
 * the lottery teams not drawn follow in their original order. Teams outside
 * the lottery keep their slot. Equal odds = all weights 1. Returns
 * lottery[r][s] like royalRumbleLottery: r = place in the order, s = slot.
 */
export function drawLottery(
  teams: number,
  lotteryTeams = 0,
  picks = 0,
  weights: number[] = [],
  options: { draws?: number; seed?: number | string } = {}
): number[][] {
  const L = Math.max(1, Math.min(teams, lotteryTeams > 0 ? lotteryTeams : teams));
  const P = Math.max(0, Math.min(L, picks > 0 ? picks : L));
  const w = Array.from({ length: L }, (_, i) => Math.max(0, weights[i] ?? (weights.length ? 0 : L - i)));
  if (!w.some((x) => x > 0)) w.fill(1);
  const draws = options.draws ?? 20000;
  const rng = createRng(options.seed ?? "lottery");
  const counts = Array.from({ length: teams }, () => new Float64Array(teams));
  for (let r = L; r < teams; r++) counts[r][r] = draws;
  for (let k = 0; k < draws; k++) {
    const left = Array.from({ length: L }, (_, i) => i);
    for (let slot = 0; slot < P; slot++) {
      const total = left.reduce((sum, i) => sum + (w[i] > 0 ? w[i] : 0), 0);
      let x = rng.next() * total;
      let pick = left.findIndex((i) => (x -= w[i] > 0 ? w[i] : 0) < 0);
      if (pick < 0 || total === 0) pick = 0;
      counts[left[pick]][slot] += 1;
      left.splice(pick, 1);
    }
    left.forEach((team, j) => (counts[team][P + j] += 1));
  }
  return counts.map((row) => Array.from(row, (c) => c / draws));
}

/** Rough ADP round for a player worth `value` next season (inverse of the pick value curve, no keeper shift). */
export function adpRoundForValue(value: number, rounds: number): number {
  if (value <= 0) return rounds;
  for (let r = 1; r <= rounds; r++) if (value >= curve(r + 0.5)) return r;
  return rounds;
}
