// Turning tool results into ledger predictions, shared by the web pages and
// the Claude connector so both save the same thing.

import type { StartSitAdvice, TeamOutlook } from "@fantasy-labs/engine";
import type { Prediction } from "./log";

type Base = { sleeperLeagueId: string; season: number; week: number };

export function startSitPredictions(
  base: Base,
  team: { rosterId: number; label?: string; opponentRosterId?: number | null; set: string[]; /** A game in this matchup has kicked off. */ started?: boolean },
  advice: StartSitAdvice
): Prediction[] {
  const recommended = advice.lineup.flatMap((s) => (s.player ? [s.player.id] : []));
  // Once a game in the matchup has kicked off, the win chance already counts real points, so it
  // isn't a fair prediction to grade: log only players whose game hasn't started.
  return [
    ...(team.started ? [] : [{
      ...base,
      tool: "start_sit" as const,
      subject: String(team.rosterId),
      label: team.label ?? null,
      prob: advice.winPct / 100,
      expected: advice.myMean,
      details: {
        recommended,
        set: team.set,
        opponent: team.opponentRosterId ?? null,
        opponentExpected: advice.oppMean,
        changes: advice.changes.map((c) => ({ in: c.in.id, out: c.out.id, winDelta: Math.round(c.winDelta * 10) / 10 })),
      },
    }]),
    ...advice.lineup.flatMap((s) =>
      s.player && s.player.projection > 0 && !s.player.locked
        ? [{ ...base, tool: "player_points" as const, subject: s.player.id, label: (s.player as { name?: string }).name ?? null, expected: s.player.projection, details: { position: s.player.position, rosterId: team.rosterId, starter: true } }]
        : []
    ),
  ];
}

export type PickupForLedger = {
  playerId: string;
  name?: string | null;
  position?: string | null;
  /** Projected points this week. */
  weekProjection: number;
  netPoints: number;
  bids?: { confidence: number; dollars: number }[] | null;
};

/** The top pickups (their points next week) and the FAAB bids suggested for them. */
export function waiverPredictions(base: Base, rosterId: number, pickups: PickupForLedger[], top = 10): Prediction[] {
  const out: Prediction[] = [];
  for (const [rank, p] of pickups.slice(0, top).entries()) {
    out.push({
      ...base,
      tool: "waiver_add",
      subject: p.playerId,
      label: p.name ?? null,
      expected: p.weekProjection,
      details: { rosterId, rank: rank + 1, position: p.position ?? null, netPointsAdded: p.netPoints },
    });
    if (p.bids?.length) {
      out.push({
        ...base,
        tool: "faab_bid",
        subject: p.playerId,
        label: p.name ?? null,
        expected: p.bids.find((b) => b.confidence === 0.75)?.dollars ?? null,
        details: { rosterId, position: p.position ?? null, bids: Object.fromEntries(p.bids.map((b) => [String(Math.round(b.confidence * 100)), b.dollars])) },
      });
    }
  }
  return out;
}

export function outlookPredictions(base: Base, outlooks: TeamOutlook[], labelOf: (rosterId: string) => string | undefined): Prediction[] {
  return outlooks.flatMap((o) => [
    { ...base, tool: "playoff_odds" as const, subject: o.id, label: labelOf(o.id) ?? null, prob: o.playoffPct / 100, details: { meanWins: o.meanWins } },
    { ...base, tool: "title_odds" as const, subject: o.id, label: labelOf(o.id) ?? null, prob: o.champPct / 100 },
  ]);
}

export function tradePrediction(base: Base, trade: { key: string; label: string; details: Record<string, unknown> }): Prediction {
  return { ...base, tool: "trade", subject: trade.key, label: trade.label, details: trade.details };
}
