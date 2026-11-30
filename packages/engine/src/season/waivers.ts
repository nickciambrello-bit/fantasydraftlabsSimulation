// Waiver pickups and FAAB bids.
//
// Pickup value: for each remaining week (through the fantasy playoffs), how
// many more projected points your best lineup scores with the player than
// without. A free agent who never cracks your lineup is worth ~0 to you no
// matter how good he is; one who fills a hole every week is worth a lot.
//
// Bid range: from your league's own completed FAAB claims. Claims are grouped
// by how they ranked among that week's winning bids (the week's top claim,
// the next two, the rest) and by part of the season, and the 25th-75th
// percentile of winning bids in the matching group becomes the range.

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
 * once he's on the team.
 */
export function rankPickups(
  roster: PlayerRef[],
  freeAgents: PlayerRef[],
  weeks: WeekRoster[],
  slots: readonly string[],
  options: { rosterFull: boolean; limit?: number }
): PickupAdvice[] {
  const advice: PickupAdvice[] = [];
  for (const fa of freeAgents) {
    const value = pickupValue(roster, fa, weeks, slots);
    if (value.pointsAdded <= 0.05) continue;
    let drop: DropCost | null = null;
    if (options.rosterFull) {
      // Cheapest drop with the new player already on the roster.
      drop = dropCosts([...roster, fa], weeks, slots).find((d) => d.player.id !== fa.id) ?? null;
    }
    const net = value.pointsAdded - (drop?.pointsLost ?? 0);
    if (net <= 0.05) continue;
    advice.push({ ...value, drop, netPoints: net });
  }
  return advice.sort((a, b) => b.netPoints - a.netPoints).slice(0, options.limit ?? 15);
}

// ---------------------------------------------------------------- FAAB

export type FaabClaim = {
  season: string | number;
  week: number;
  /** Winning bid in dollars. */
  bid: number;
  /** The league's FAAB budget that season. */
  budget: number;
};

export type SeasonPhase = "early" | "mid" | "late";
export type ClaimTier = "top" | "next" | "rest";

export function seasonPhase(week: number): SeasonPhase {
  return week <= 4 ? "early" : week <= 10 ? "mid" : "late";
}

export function tierForRank(rank: number): ClaimTier {
  return rank === 1 ? "top" : rank <= 3 ? "next" : "rest";
}

export type BidRange = {
  /** Fractions of the season's budget. */
  low: number;
  typical: number;
  high: number;
  /** How many past winning bids this range comes from. */
  sample: number;
  /** Which group of claims the range came from. */
  basis: string;
};

/**
 * Builds the bid model from completed winning claims. Within each week, the
 * highest winning bid is that week's "top" claim, the next two are "next",
 * and the rest are "rest". $0 claims count: they're real outcomes.
 */
export function buildFaabModel(claims: FaabClaim[]) {
  const groups = new Map<string, number[]>();
  const byWeek = new Map<string, FaabClaim[]>();
  for (const c of claims) {
    if (!(c.budget > 0)) continue;
    const key = `${c.season}|${c.week}`;
    if (!byWeek.has(key)) byWeek.set(key, []);
    byWeek.get(key)!.push(c);
  }
  for (const weekClaims of byWeek.values()) {
    weekClaims.sort((a, b) => b.bid - a.bid);
    weekClaims.forEach((c, i) => {
      const share = c.bid / c.budget;
      for (const key of [`${seasonPhase(c.week)}|${tierForRank(i + 1)}`, `all|${tierForRank(i + 1)}`]) {
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(share);
      }
    });
  }
  for (const list of groups.values()) list.sort((a, b) => a - b);

  return {
    claimCount: claims.length,
    /** Bid range for a pickup ranked `rank` among this week's targets. */
    range(week: number, rank: number): BidRange | null {
      const tier = tierForRank(rank);
      const phase = seasonPhase(week);
      const MIN = 8;
      const specific = groups.get(`${phase}|${tier}`) ?? [];
      const list = specific.length >= MIN ? specific : groups.get(`all|${tier}`) ?? [];
      if (list.length === 0) return null;
      const q = (p: number) => list[Math.min(list.length - 1, Math.floor(p * (list.length - 1) + 0.5))];
      return {
        low: q(0.25),
        typical: q(0.5),
        high: q(0.75),
        sample: list.length,
        basis: `${tier === "top" ? "each week's top claim" : tier === "next" ? "each week's 2nd-3rd claims" : "other claims"}${specific.length >= MIN ? `, ${phase} season` : ", all weeks"}`,
      };
    },
  };
}
