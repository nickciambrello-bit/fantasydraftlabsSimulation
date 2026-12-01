// Waiver pickups and FAAB bids.
//
// Pickup value: for each remaining week (through the fantasy playoffs), how
// many more projected points your best lineup scores with the player than
// without. A free agent who never cracks your lineup is worth ~0 to you no
// matter how good he is; one who fills a hole every week is worth a lot.
//
// Bids: from your league's own winning FAAB claims, this season and past ones.
// Each past claim is weighted by how much it resembles the target (same
// position, similar projected rank, close in time, this season counting most),
// and the bid for a given chance of winning is a weighted quantile of what
// winners paid.

import { bestProjectedLineup, type WeeklyPlayer } from "./matchup";

export type WeekRoster = {
  week: number;
  /** Projection for every player this week; players absent from the map project 0. */
  projections: Map<string, number>;
};

export type PlayerRef = { id: string; position: string };

function lineupTotal(players: PlayerRef[], projections: Map<string, number>, slots: readonly string[]): number {
  const weekly: WeeklyPlayer[] = players.map((p) => ({ id: p.id, position: p.position, projection: projections.get(p.id) ?? 0 }));
  return bestProjectedLineup(weekly, slots).reduce((sum, s) => sum + (s.player?.projection ?? 0), 0);
}

export type PickupValue = {
  player: PlayerRef;
  /** Projected starting-lineup points added over the remaining weeks. */
  pointsAdded: number;
  byWeek: { week: number; added: number }[];
  /** Weeks in which he'd be in your best lineup. */
  weeksStarting: number;
};

/** Value of adding one player to your roster, week by week. */
export function pickupValue(
  roster: PlayerRef[],
  candidate: PlayerRef,
  weeks: WeekRoster[],
  slots: readonly string[]
): PickupValue {
  const byWeek = weeks.map((w) => {
    const without = lineupTotal(roster, w.projections, slots);
    const withHim = lineupTotal([...roster, candidate], w.projections, slots);
    return { week: w.week, added: Math.max(0, withHim - without) };
  });
  return {
    player: candidate,
    pointsAdded: byWeek.reduce((s, w) => s + w.added, 0),
    byWeek,
    weeksStarting: byWeek.filter((w) => w.added > 0.05).length,
  };
}

export type DropCost = { player: PlayerRef; pointsLost: number };

/** What each of your players is worth to your lineup over the remaining weeks; cheapest to drop first. */
export function dropCosts(roster: PlayerRef[], weeks: WeekRoster[], slots: readonly string[]): DropCost[] {
  return roster
    .map((player) => {
      const rest = roster.filter((p) => p.id !== player.id);
      const lost = weeks.reduce(
        (s, w) => s + Math.max(0, lineupTotal(roster, w.projections, slots) - lineupTotal(rest, w.projections, slots)),
        0
      );
      return { player, pointsLost: lost };
    })
    .sort((a, b) => a.pointsLost - b.pointsLost);
}

export type PickupAdvice = PickupValue & {
  /** Your player to drop for him (null if you have an open roster spot). */
  drop: DropCost | null;
  /** pointsAdded minus what the dropped player was worth. */
  netPoints: number;
};

/**
 * Ranks free agents by net projected starter points over the remaining weeks.
 * With a full roster, each pickup is paired with the drop that costs least
 * once he's on the team. With includeAll, players who wouldn't help are kept
 * (at 0) so a position view can list everyone available.
 */
export function rankPickups(
  roster: PlayerRef[],
  freeAgents: PlayerRef[],
  weeks: WeekRoster[],
  slots: readonly string[],
  options: { rosterFull: boolean; limit?: number; includeAll?: boolean }
): PickupAdvice[] {
  const advice: PickupAdvice[] = [];
  for (const fa of freeAgents) {
    const value = pickupValue(roster, fa, weeks, slots);
    if (value.pointsAdded <= 0.05) {
      if (options.includeAll) advice.push({ ...value, drop: null, netPoints: 0 });
      continue;
    }
    let drop: DropCost | null = null;
    if (options.rosterFull) {
      // Cheapest drop with the new player already on the roster.
      drop = dropCosts([...roster, fa], weeks, slots).find((d) => d.player.id !== fa.id) ?? null;
    }
    const net = value.pointsAdded - (drop?.pointsLost ?? 0);
    if (net <= 0.05 && !options.includeAll) continue;
    advice.push({ ...value, drop, netPoints: Math.max(0, net) });
  }
  return advice.sort((a, b) => b.netPoints - a.netPoints).slice(0, options.limit ?? 15);
}

// ---------------------------------------------------------------- FAAB

export type FaabClaim = {
  season: number;
  week: number;
  playerId: string;
  name?: string;
  position: string;
  /** Player's projected rank at his position the week of the claim (1 = best); null if unknown. */
  posRank: number | null;
  /** Bid in dollars. */
  bid: number;
  /** The league's FAAB budget that season. */
  budget: number;
  /** True for the winning claim; false for bids that lost. */
  won: boolean;
};

export type FaabTarget = { season: number; week: number; position: string; posRank: number | null };

export type FaabWeights = {
  /** Weight multiplier per season back (this season 1, last season this, ...). */
  seasonDecay: number;
  /** Weeks apart at which a claim's weight falls to 1/e. */
  weekScale: number;
  /** Weight of a claim at a different position. */
  otherPosition: number;
  /** Spread of the quality match, in log position rank. */
  qualityBandwidth: number;
};

export const DEFAULT_FAAB_WEIGHTS: FaabWeights = { seasonDecay: 0.5, weekScale: 4, otherPosition: 0.15, qualityBandwidth: 0.6 };

const UNRANKED = 80;

/** How much a past winning claim tells us about this target: same position, similar quality, recent. */
export function claimWeight(claim: FaabClaim, target: FaabTarget, w: FaabWeights = DEFAULT_FAAB_WEIGHTS): number {
  const seasonsAgo = Math.max(0, target.season - claim.season);
  const time = Math.pow(w.seasonDecay, seasonsAgo) * Math.exp(-Math.abs(target.week - claim.week) / w.weekScale);
  const position = claim.position === target.position ? 1 : w.otherPosition;
  const d = (Math.log(claim.posRank ?? UNRANKED) - Math.log(target.posRank ?? UNRANKED)) / w.qualityBandwidth;
  return time * position * Math.exp(-0.5 * d * d);
}

/**
 * Fact-check correction (docs/backtests/jando-factcheck.md): replaying every
 * JandO winning claim from the claims before it, the raw "50%" bid beat the
 * winning bid only 37% of the time and the "75%" bid 66%, because prices rise
 * over time. So each confidence reads a higher quantile of past winning bids.
 * Fit on 2025 claims, checked on 2026.
 */
export const FAAB_QUANTILES: Record<string, number> = { "0.50": 0.62, "0.75": 0.83, "0.90": 0.92 };

export function faabQuantileFor(confidence: number): number {
  return FAAB_QUANTILES[confidence.toFixed(2)] ?? confidence;
}

export type BidAdvice = {
  /** Dollars to bid for each chance of winning the claim. */
  bids: { confidence: number; dollars: number }[];
  /** One dollar more than any other team has left: wins for sure (barring ties). */
  guaranteed: number | null;
  /** How many past claims the estimate effectively rests on. */
  effectiveSample: number;
  /** Past winning claims that count most, highest weight first. */
  comparables: (FaabClaim & { weight: number })[];
  /** Chance a given bid wins, from the same weighted claims. */
  winChance: (dollars: number) => number;
};

/**
 * Bid advice for one target. The price you have to beat is what the winner of
 * a comparable claim paid, so the chance a bid of $b wins is the weighted share
 * of comparable winning bids below b (as a share of budget). Bids for 50/75/90%
 * are the weighted quantiles plus $1 to beat the tie, capped at the guaranteed
 * bid when other teams' remaining money is known.
 */
export function faabBidAdvice(
  claims: FaabClaim[],
  target: FaabTarget,
  options: { budget: number; richestOpponentLeft?: number; confidences?: number[]; weights?: FaabWeights; calibrated?: boolean }
): BidAdvice {
  const winners = claims
    .filter((c) => c.won && c.budget > 0)
    .map((c) => ({ ...c, weight: claimWeight(c, target, options.weights), share: c.bid / c.budget }))
    .filter((c) => c.weight > 1e-6)
    .sort((a, b) => a.share - b.share);
  const total = winners.reduce((s, c) => s + c.weight, 0);
  const sumSq = winners.reduce((s, c) => s + c.weight * c.weight, 0);
  const guaranteed = options.richestOpponentLeft !== undefined ? options.richestOpponentLeft + 1 : null;
  const cap = (d: number) => (guaranteed !== null ? Math.min(d, guaranteed) : d);

  const quantile = (p: number) => {
    let acc = 0;
    for (const c of winners) {
      acc += c.weight;
      if (acc >= p * total - 1e-12) return c.share;
    }
    return winners.length ? winners[winners.length - 1].share : 0;
  };
  const winChance = (dollars: number) => {
    if (guaranteed !== null && dollars >= guaranteed) return 1;
    if (total === 0) return 0;
    const share = dollars / options.budget;
    // Strictly below wins; a tie counts half.
    let below = 0;
    for (const c of winners) below += c.share < share - 1e-9 ? c.weight : Math.abs(c.share - share) <= 1e-9 ? c.weight / 2 : 0;
    return below / total;
  };

  return {
    bids: total === 0 ? [] : (options.confidences ?? [0.5, 0.75, 0.9]).map((confidence) => ({
      confidence,
      dollars: cap(Math.round(quantile(options.calibrated === false ? confidence : faabQuantileFor(confidence)) * options.budget) + 1),
    })),
    guaranteed,
    effectiveSample: sumSq > 0 ? (total * total) / sumSq : 0,
    comparables: [...winners].sort((a, b) => b.weight - a.weight).slice(0, 5).map(({ share: _share, ...c }) => c),
    winChance,
  };
}
