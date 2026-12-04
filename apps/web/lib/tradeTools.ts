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
    const [round, from] = id.split("-").map(Number);
    const o = outlooks.get(String(from));
    return o ? expectedPickValue(o.slotOdds, round, keepers) : 0;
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
  return {
    teams,
    weeks,
    slots,
    limit: { size: size || 99, valueOf: rosOf },
    pickValue,
    pickOwner: input.pickOwner,
    keeperValue,
    contender: (id) => (outlooks.get(id)?.champPct ?? 0) >= 5,
    rate: input.rate ?? DEFAULT_PICK_RATE,
  };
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
    return { now: nowDelta, future, worth: nowDelta * weight + future / ctx.rate, dropped: dropped[id] ?? [] };
  };
  return { a: side(trade.teamA, trade.bPicks, trade.aPicks), b: side(trade.teamB, trade.aPicks, trade.bPicks) };
}

export type CounterOffer = {
  /** Which side adds something: "a" (the asking team) or "b". */
  from: "a" | "b";
  /** The player id or pick id added. */
  item: string;
  kind: "player" | "pick";
  trade: FullTrade;
  worth: { a: SideWorth; b: SideWorth };
};

/** A trade is "fair" when the two sides' worth is within this many points. */
export const FAIR_GAP = 4;

/**
 * Counter-offers that even out a lopsided trade: the side that comes out
 * ahead adds one more player or pick. Ranked by how even the result is,
 * keeping the side that adds no worse than break-even where possible.
 */
export function counterOffers(ctx: TradeContext, trade: FullTrade, limit = 3): CounterOffer[] {
  const cache = new Map<string, number>();
  const base = tradeWorth(ctx, trade, cache);
  const gap = base.a.worth - base.b.worth;
  if (Math.abs(gap) <= FAIR_GAP) return [];
  const from: "a" | "b" = gap > 0 ? "a" : "b";
  const teamId = from === "a" ? trade.teamA : trade.teamB;
  const team = ctx.teams.find((t) => t.id === teamId)!;
  const used = new Set([...trade.aGives, ...trade.bGives]);
  const usedPicks = new Set([...trade.aPicks, ...trade.bPicks]);
  const players = team.players
    .filter((p) => !used.has(p.id))
    .sort((x, y) => ctx.limit.valueOf(y.id) - ctx.limit.valueOf(x.id))
    .slice(0, 15)
    .map((p) => ({ item: p.id, kind: "player" as const }));
  const picks = [...ctx.pickOwner.entries()]
    .filter(([id, owner]) => owner === teamId && !usedPicks.has(id))
    .map(([id]) => ({ item: id, kind: "pick" as const }));
  const options: CounterOffer[] = [];
  for (const c of [...players, ...picks]) {
    const t: FullTrade =
      c.kind === "player"
        ? from === "a"
          ? { ...trade, aGives: [...trade.aGives, c.item] }
          : { ...trade, bGives: [...trade.bGives, c.item] }
        : from === "a"
          ? { ...trade, aPicks: [...trade.aPicks, c.item] }
          : { ...trade, bPicks: [...trade.bPicks, c.item] };
    const w = tradeWorth(ctx, t, cache);
    options.push({ from, item: c.item, kind: c.kind, trade: t, worth: w });
  }
  const adder = (o: CounterOffer) => (from === "a" ? o.worth.a.worth : o.worth.b.worth);
  const newGap = (o: CounterOffer) => Math.abs(o.worth.a.worth - o.worth.b.worth);
  return options
    .filter((o) => newGap(o) < Math.abs(gap))
    .sort((x, y) => Number(adder(y) >= 0) - Number(adder(x) >= 0) || newGap(x) - newGap(y))
    .slice(0, limit);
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
    const pickSets = (ps: string[]) => [...ps.map((p) => [p]), ...pairs(ps.slice(0, 5))];
    // Picks for players: you buy from a team out of the race, or sell to a contender.
    if (!ctx.contender(partner.id)) for (const y of theirTop.slice(0, 6)) for (const ps of pickSets(myPicks)) candidates.push(t([], [y], ps, []));
    if (ctx.contender(partner.id)) for (const x of myTop.slice(0, 6)) for (const ps of pickSets(theirPicks)) candidates.push(t([x], [], [], ps));

    const scored: TradeIdea[] = [];
    for (const c of candidates) {
      const w = tradeWorth(ctx, c, cache);
      if (w.a.worth < minGain || w.b.worth < minGain) continue;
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
