// Loads everything the trade finder and counter-offers need for one league:
// the season model, every team's outlook (title odds, draft-slot odds) and
// who owns each of next year's picks.

import { evaluateTrade, simulateRestOfSeason, type TeamOutlook } from "@fantasy-labs/engine";
import type { LeagueRules } from "./leagueRules";
import { keeperCostRound, loadSeasonModel } from "./seasonModel";
import { fetchTradedPicks } from "./sleeperSeason";
import { buildTradeContext, findTrades, type FullTrade } from "./tradeTools";

export async function loadTradeSetup(sleeperLeagueId: string, savedRules: Partial<LeagueRules> | null | undefined, seed: string) {
  const [model, tradedPicks] = await Promise.all([loadSeasonModel(sleeperLeagueId, seed, savedRules), fetchTradedPicks(sleeperLeagueId).catch(() => [])]);
  const { rosters, draftRounds, draftSeason } = model;
  const pickOwner = new Map<string, string>();
  for (const r of rosters) for (let round = 1; round <= draftRounds; round++) pickOwner.set(`${round}-${r.roster_id}`, String(r.roster_id));
  for (const t of tradedPicks) if (Number(t.season) === draftSeason && t.round <= draftRounds) pickOwner.set(`${t.round}-${t.roster_id}`, String(t.owner_id));
  const outlookList = model.inSeason ? simulateRestOfSeason(model.teams, { ...model.simOptions, sims: 2000 }) : null;
  const uniform = Array(rosters.length).fill(1 / Math.max(1, rosters.length));
  const outlooks = new Map<string, TeamOutlook>(
    model.teams.map((t) => [
      t.id,
      outlookList?.find((o) => o.id === t.id) ?? { id: t.id, playoffPct: 0, champPct: 0, meanWins: 0, starterPoints: 0, playoffStarterPoints: 0, slotOdds: uniform },
    ])
  );
  const ctx = buildTradeContext({
    teams: model.teams,
    weeks: [...model.regularWeeks, ...model.playoffWeeks],
    slots: model.slots,
    keepers: model.keepers,
    draftRounds,
    rules: model.rules,
    keptThisYear: model.keptThisYear,
    draftedRound: model.draftedRound,
    nextSeasonValue: model.nextSeasonValue,
    keeperCostRound,
    outlooks,
    pickOwner,
  });
  const playerName = (id: string) => model.info.get(id)?.name ?? id;
  const teamName = (rosterId: string | number) => model.names[Number(rosterId)]?.name ?? `Team ${rosterId}`;
  const pickName = (id: string) => {
    const [round, from] = id.split("-").map(Number);
    return `${draftSeason} round ${round}${pickOwner.get(id) === String(from) ? "" : ` (${teamName(from)}'s)`}`;
  };
  /** Trade ideas for `me`, each confirmed with a simulation of the rest of the season. */
  const ideas = (me: string, opts: { limit?: number; sims?: number } = {}) =>
    findTrades(ctx, me, { limit: opts.limit ?? 6 }).map((idea) => {
      const ev = model.inSeason ? evaluateTrade(model.teams, idea.trade, { ...model.simOptions, sims: opts.sims ?? 1200 }, ctx.limit) : null;
      return { ...idea, odds: ev ? { a: { before: ev.a.before, after: ev.a.after }, b: { before: ev.b.before, after: ev.b.after } } : null };
    });
  const describe = (t: FullTrade) => ({
    youGive: [...t.aGives.map(playerName), ...t.aPicks.map(pickName)],
    youGet: [...t.bGives.map(playerName), ...t.bPicks.map(pickName)],
  });
  return { model, ctx, outlooks, pickOwner, playerName, teamName, pickName, ideas, describe };
}
