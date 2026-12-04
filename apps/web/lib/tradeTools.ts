// Trade helpers on top of the season simulation: one "worth" number per side
// of a trade (this season's lineup points + next year's picks and keeper at
// the league's going rate), counter-offers that even out a lopsided deal,
// and a trade finder that looks for deals both teams should want.
//
// Everything here is deterministic (projected lineups, not simulated seasons)
// so thousands of candidate trades can be scored quickly; the few that are
// shown get the full simulation for title odds.

import {
  applyTradeWithDrops,
  DEFAULT_PICK_RATE,
  expectedPickValue,
  keeperSurplus,
  lineupPoints,
  type LeagueTeam,
  type RosterLimit,
  type SimWeek,
  type TeamOutlook,
  type Trade,
} from "@fantasy-labs/engine";
import { canKeep, type LeagueRules } from "./leagueRules";

/** A trade with draft picks: pick ids are `${round}-${originalRosterId}`. */
export type FullTrade = Trade & { aPicks: string[]; bPicks: string[] };

export type SideWorth = {
  /** Change in projected starting-lineup points, rest of this season (after any forced drops). */
  now: number;
  /** Change in next year's pick value plus best-keeper value (pick points). */
  future: number;
  /** One number: now x weight + future / going rate. Out of the race, this season counts a quarter. */
  worth: number;
  /** Players this team would have to drop to fit its roster. */
  dropped: string[];
  /**
   * Market value this side gets minus what it gives, in this-season starter
   * points: each player at the most a contender would gain from him (this
   * season's lineup + keeper value), each pick at the going rate. Zero = a
   * fair price; this is what counter-offers even out.
   */
  market: number;
};

export type TradeContext = {
  teams: LeagueTeam[];
  /** Remaining regular-season and playoff weeks. */
  weeks: SimWeek[];
  slots: readonly string[];
  limit: RosterLimit;
  /** Value of a pick id given its original team's draft-slot odds. */
  pickValue: (pickId: string) => number;
  /** Who owns each pick id now (roster id as string). */
  pickOwner: Map<string, string>;
  /** Best keeper surplus for a set of players on this team. */
  keeperValue: (teamId: string, players: { id: string }[]) => number;
  /** In the title race (title odds 5% or more)? */
  contender: (teamId: string) => boolean;
  rate: number;
  /** Market price of a player (this-season starter points): the most any contender other than `owner` would gain from adding him. */
  marketValue: (playerId: string, owner: string) => number;
};

/** Out of the race, a point this season is worth a quarter of a point next year to the team. */
export const SELLER_NOW_WEIGHT = 0.25;

export function buildTradeContext(input: {
  teams: LeagueTeam[];
  weeks: SimWeek[];
  slots: readonly string[];
  keepers: number;
  draftRounds: number;
  rules: LeagueRules;
  keptThisYear: Set<string>;
  draftedRound: Map<string, number>;
  nextSeasonValue: (id: string) => number;
  keeperCostRound: (draftedRound: number | undefined, value: number, draftRounds: number, rules: LeagueRules, keptThisYear: boolean) => number;
  outlooks: Map<string, TeamOutlook>;
  pickOwner: Map<string, string>;
  rate?: number;
}): TradeContext {
  const { teams, weeks, slots, keepers, draftRounds, rules, keptThisYear, draftedRound, nextSeasonValue, outlooks } = input;
  const ros = new Map<string, number>();
  const rosOf = (id: string) => {
    if (!ros.has(id)) ros.set(id, weeks.reduce((s, w) => s + (w.projections.get(id) ?? 0), 0));
    return ros.get(id)!;
  };
  const size = slots.filter((s) => s !== "IR" && s !== "TAXI").length;
  const pickValue = (id: string) => {
    const [round, from] = id.split("-");
    const o = outlooks.get(from);
    return o ? expectedPickValue(o.slotOdds, Number(round), keepers) : 0;
  };
  const keeperValue = (teamId: string, players: { id: string }[]) => {
    const o = outlooks.get(teamId);
    if (!o || keepers <= 0) return 0;
    let best = 0;
    for (const p of players) {
      const kept = keptThisYear.has(p.id);
      if (!canKeep(rules, draftedRound.get(p.id), kept)) continue;
      const round = input.keeperCostRound(draftedRound.get(p.id), nextSeasonValue(p.id), draftRounds, rules, kept);
      best = Math.max(best, keeperSurplus(nextSeasonValue(p.id), expectedPickValue(o.slotOdds, round, keepers)));
    }
    return best;
  };
  const rate = input.rate ?? DEFAULT_PICK_RATE;
  const contender = (id: string) => (outlooks.get(id)?.champPct ?? 0) >= 5;
  const limit: RosterLimit = { size: size || 99, valueOf: rosOf };
  // The price a seller can get: a player goes to whichever contender gains the
  // most from him (his lineup points this season, after any roster drop, plus
  // keeper value next year at the going rate). With several contenders
  // bidding, that's roughly what JandO's deadline deals paid.
  const market = new Map<string, number>();
  const baseLineup = new Map<string, number>();
  const baseKeeper = new Map<string, number>();
  const marketValue = (playerId: string, owner: string) => {
    const key = `${playerId}|${owner}`;
    if (market.has(key)) return market.get(key)!;
    const player = teams.find((t) => t.id === owner)?.players.find((p) => p.id === playerId);
    let best = 0;
    if (player) {
      for (const buyer of teams) {
        if (buyer.id === owner || !contender(buyer.id)) continue;
        if (!baseLineup.has(buyer.id)) baseLineup.set(buyer.id, lineupPoints(buyer.players, weeks, slots));
        if (!baseKeeper.has(buyer.id)) baseKeeper.set(buyer.id, keeperValue(buyer.id, buyer.players));
        const { teams: after } = applyTradeWithDrops(teams, { teamA: buyer.id, teamB: owner, aGives: [], bGives: [playerId] }, limit);
        const got = after.find((t) => t.id === buyer.id)!;
        const gain = lineupPoints(got.players, weeks, slots) - baseLineup.get(buyer.id)! + (keeperValue(buyer.id, got.players) - baseKeeper.get(buyer.id)!) / rate;
        best = Math.max(best, gain);
      }
      // Never below what he's worth to the owner (a contender won't sell a starter for less than he adds to its own lineup).
      const own = teams.find((t) => t.id === owner)!;
      const without = own.players.filter((p) => p.id !== playerId);
      const lineupLoss = lineupPoints(own.players, weeks, slots) - lineupPoints(without, weeks, slots);
      const keeperLoss = keeperValue(owner, own.players) - keeperValue(owner, without);
      best = Math.max(best, lineupLoss * (contender(owner) ? 1 : SELLER_NOW_WEIGHT) + keeperLoss / rate);
    }
    market.set(key, best);
    return best;
  };
  return {
    teams,
    weeks,
    slots,
    limit,
    pickValue,
    pickOwner: input.pickOwner,
    keeperValue,
    contender,
    rate,
    marketValue,
  };
}

/** Market value of everything in a list of players and picks (this-season starter points). */
function marketOf(ctx: TradeContext, owner: string, players: string[], picks: string[]): number {
  return players.reduce((s, id) => s + ctx.marketValue(id, owner), 0) + picks.reduce((s, id) => s + ctx.pickValue(id), 0) / ctx.rate;
}

/** What a trade is worth to each side. */
export function tradeWorth(ctx: TradeContext, trade: FullTrade, cache = new Map<string, number>()): { a: SideWorth; b: SideWorth } {
  const { teams: after, dropped } = applyTradeWithDrops(ctx.teams, trade, ctx.limit);
  const side = (id: string, picksIn: string[], picksOut: string[]): SideWorth => {
    const before = ctx.teams.find((t) => t.id === id)!;
    const now = after.find((t) => t.id === id)!;
    const key = `${id}|before`;
    if (!cache.has(key)) cache.set(key, lineupPoints(before.players, ctx.weeks, ctx.slots));
    const nowDelta = lineupPoints(now.players, ctx.weeks, ctx.slots) - cache.get(key)!;
    const kKey = `${id}|keeper`;
    if (!cache.has(kKey)) cache.set(kKey, ctx.keeperValue(id, before.players));
    const keeperDelta = ctx.keeperValue(id, now.players) - cache.get(kKey)!;
    const pickDelta = picksIn.reduce((s, p) => s + ctx.pickValue(p), 0) - picksOut.reduce((s, p) => s + ctx.pickValue(p), 0);
    const future = pickDelta + keeperDelta;
    const weight = ctx.contender(id) ? 1 : SELLER_NOW_WEIGHT;
    return { now: nowDelta, future, worth: nowDelta * weight + future / ctx.rate, dropped: dropped[id] ?? [], market: 0 };
  };
  const aGets = marketOf(ctx, trade.teamB, trade.bGives, trade.bPicks);
  const bGets = marketOf(ctx, trade.teamA, trade.aGives, trade.aPicks);
  const a = side(trade.teamA, trade.bPicks, trade.aPicks);
  const b = side(trade.teamB, trade.aPicks, trade.bPicks);
  a.market = aGets - bGets;
  b.market = bGets - aGets;
  return { a, b };
}

export type CounterOffer = {
  /** Which side adds something: "a" (the asking team) or "b". */
  from: "a" | "b";
  /** The player id or pick id added (for a swap, the better pick the adding side gives). */
  item: string;
  /** "swap": the adding side's `item` pick for the other side's `swapFor` pick. */
  kind: "player" | "pick" | "swap";
  swapFor?: string;
  trade: FullTrade;
  worth: { a: SideWorth; b: SideWorth };
};

/** A trade is "fair" when the market values of the two sides are within this many points. */
export const FAIR_GAP = 4;

/** Is this trade a fair price? Within FAIR_GAP points or 10% of the bigger side. */
export function isFair(w: { a: SideWorth }, size = 0): boolean {
  return Math.abs(w.a.market) <= Math.max(FAIR_GAP, 0.1 * size);
}

/**
 * Counter-offers that bring a lopsided trade to a fair price: the side getting
 * more adds one player, one pick, or swaps one of its picks for a later one of
 * the other side's (the way most of JandO's deadline deals were done). Ranked
 * by how close to a fair price the result is (the best of each kind first).
 */
export function counterOffers(ctx: TradeContext, trade: FullTrade, limit = 3): CounterOffer[] {
  const cache = new Map<string, number>();
  const base = tradeWorth(ctx, trade, cache);
  const gap = base.a.market;
  if (Math.abs(gap) <= FAIR_GAP) return [];
  const from: "a" | "b" = gap > 0 ? "a" : "b";
  const teamId = from === "a" ? trade.teamA : trade.teamB;
  const otherId = from === "a" ? trade.teamB : trade.teamA;
  const team = ctx.teams.find((t) => t.id === teamId)!;
  const used = new Set([...trade.aGives, ...trade.bGives]);
  const usedPicks = new Set([...trade.aPicks, ...trade.bPicks]);
  const players = team.players
    .filter((p) => !used.has(p.id) && p.position !== "K" && p.position !== "DEF")
    .sort((x, y) => ctx.limit.valueOf(y.id) - ctx.limit.valueOf(x.id))
    .slice(0, 15)
    .map((p) => ({ item: p.id, kind: "player" as const }));
  const picksOf = (owner: string) => [...ctx.pickOwner.entries()].filter(([id, o]) => o === owner && !usedPicks.has(id)).map(([id]) => id);
  const myPicks = picksOf(teamId);
  const theirPicks = picksOf(otherId);
  const picks = myPicks.map((id) => ({ item: id, kind: "pick" as const }));
  const swaps = myPicks.flatMap((mine) =>
    theirPicks.filter((theirs) => ctx.pickValue(theirs) < ctx.pickValue(mine)).map((theirs) => ({ item: mine, kind: "swap" as const, swapFor: theirs }))
  );
  const options: CounterOffer[] = [];
  for (const c of [...players, ...picks, ...swaps]) {
    let t: FullTrade;
    if (c.kind === "player") t = from === "a" ? { ...trade, aGives: [...trade.aGives, c.item] } : { ...trade, bGives: [...trade.bGives, c.item] };
    else if (c.kind === "pick") t = from === "a" ? { ...trade, aPicks: [...trade.aPicks, c.item] } : { ...trade, bPicks: [...trade.bPicks, c.item] };
    else
      t =
        from === "a"
          ? { ...trade, aPicks: [...trade.aPicks, c.item], bPicks: [...trade.bPicks, c.swapFor!] }
          : { ...trade, bPicks: [...trade.bPicks, c.item], aPicks: [...trade.aPicks, c.swapFor!] };
    const w = tradeWorth(ctx, t, cache);
    options.push({ from, item: c.item, kind: c.kind, swapFor: "swapFor" in c ? c.swapFor : undefined, trade: t, worth: w });
  }
  const adder = (o: CounterOffer) => (from === "a" ? o.worth.a.worth : o.worth.b.worth);
  const newGap = (o: CounterOffer) => Math.abs(o.worth.a.market);
  // Closest to a fair price first; between equally close ones, the one that still leaves the adding side better off.
  const ranked = options
    .filter((o) => newGap(o) < Math.abs(gap))
    .sort((x, y) => Math.round(newGap(x)) - Math.round(newGap(y)) || Number(adder(y) >= 0) - Number(adder(x) >= 0));
  // One suggestion per kind first (a pick, a swap, a player), then the rest.
  const out: CounterOffer[] = [];
  for (const kind of ["pick", "swap", "player"] as const) {
    const o = ranked.find((x) => x.kind === kind);
    if (o) out.push(o);
  }
  out.sort((x, y) => newGap(x) - newGap(y));
  for (const o of ranked) if (!out.includes(o)) out.push(o);
  return out.slice(0, limit);
}

export type TradeIdea = { trade: FullTrade; worth: { a: SideWorth; b: SideWorth }; score: number };

/**
 * Trade ideas for team `me`: 1-for-1, 2-for-1 and 1-for-2 player swaps, and
 * players for picks, with every other team. Keeps deals both sides gain from
 * (each side's worth above `minGain`), best for you first, at most
 * `perPartner` per team. Contenders are offered players; teams out of the
 * race are offered picks for their best players.
 */
export function findTrades(ctx: TradeContext, me: string, options: { perPartner?: number; limit?: number; minGain?: number; maxPickRound?: number } = {}): TradeIdea[] {
  const perPartner = options.perPartner ?? 2;
  const limit = options.limit ?? 8;
  const minGain = options.minGain ?? 1;
  const maxPickRound = options.maxPickRound ?? 8;
  const cache = new Map<string, number>();
  const mine = ctx.teams.find((t) => t.id === me);
  if (!mine) return [];
  const top = (t: LeagueTeam, n: number) =>
    [...t.players].sort((x, y) => ctx.limit.valueOf(y.id) - ctx.limit.valueOf(x.id)).slice(0, n).map((p) => p.id);
  const picksOf = (id: string) =>
    [...ctx.pickOwner.entries()]
      .filter(([pid, owner]) => owner === id && Number(pid.split("-")[0]) <= maxPickRound)
      .map(([pid]) => pid)
      .sort((x, y) => ctx.pickValue(y) - ctx.pickValue(x));
  const pairs = <T,>(xs: T[]) => xs.flatMap((x, i) => xs.slice(i + 1).map((y) => [x, y] as [T, T]));
  const myTop = top(mine, 10);
  const myPicks = picksOf(me).slice(0, 8);
  const ideas: TradeIdea[] = [];

  for (const partner of ctx.teams) {
    if (partner.id === me) continue;
    const theirTop = top(partner, 10);
    const theirPicks = picksOf(partner.id).slice(0, 8);
    const candidates: FullTrade[] = [];
    const t = (aGives: string[], bGives: string[], aPicks: string[] = [], bPicks: string[] = []): FullTrade => ({ teamA: me, teamB: partner.id, aGives, bGives, aPicks, bPicks });
    for (const x of myTop) for (const y of theirTop) candidates.push(t([x], [y]));
    for (const [x1, x2] of pairs(myTop.slice(0, 7))) for (const y of theirTop.slice(0, 6)) candidates.push(t([x1, x2], [y]));
    for (const x of myTop.slice(0, 6)) for (const [y1, y2] of pairs(theirTop.slice(0, 7))) candidates.push(t([x], [y1, y2]));
    const pickSets = (ps: string[]) => [...ps.map((p) => [p]), ...pairs(ps.slice(0, 6))];
    // Picks for players: you buy from a team out of the race, or sell to a contender.
    if (!ctx.contender(partner.id)) for (const y of theirTop.slice(0, 6)) for (const ps of pickSets(myPicks)) candidates.push(t([], [y], ps, []));
    if (ctx.contender(partner.id)) for (const x of myTop.slice(0, 6)) for (const ps of pickSets(theirPicks)) candidates.push(t([x], [], [], ps));

    const scored: TradeIdea[] = [];
    for (const c of candidates) {
      const w = tradeWorth(ctx, c, cache);
      if (w.a.worth < minGain || w.b.worth < minGain) continue;
      // Only fair prices: a team out of the race shouldn't sell a star for a late pick.
      const size = marketOf(ctx, c.teamA, c.aGives, c.aPicks) + marketOf(ctx, c.teamB, c.bGives, c.bPicks);
      if (Math.abs(w.a.market) > Math.max(FAIR_GAP * 2, 0.15 * size)) continue;
      scored.push({ trade: c, worth: w, score: w.a.worth + 0.5 * w.b.worth });
    }
    scored.sort((x, y) => y.score - x.score);
    // Don't show near-copies: skip ideas that reuse a player or pick already shown for this partner.
    const seen = new Set<string>();
    for (const s of scored) {
      const items = [...s.trade.aGives, ...s.trade.bGives, ...s.trade.aPicks, ...s.trade.bPicks];
      if (items.some((i) => seen.has(i))) continue;
      items.forEach((i) => seen.add(i));
      ideas.push(s);
      if (ideas.filter((i) => i.trade.teamB === partner.id).length >= perPartner) break;
    }
  }
  return ideas.sort((x, y) => y.score - x.score).slice(0, limit);
}

/** URL query for the trade calculator with this trade filled in. */
export function tradeQuery(trade: FullTrade): string {
  const q = new URLSearchParams({ team: trade.teamA, with: trade.teamB });
  if (trade.aGives.length) q.set("give", trade.aGives.join(","));
  if (trade.bGives.length) q.set("get", trade.bGives.join(","));
  if (trade.aPicks.length) q.set("pgive", trade.aPicks.join(","));
  if (trade.bPicks.length) q.set("pget", trade.bPicks.join(","));
  return q.toString();
}
