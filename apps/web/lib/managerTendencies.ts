// Manager tendencies: how each current manager in a league has drafted (and
// traded) in the league's past seasons. Feeds the Claude connector's
// manager_tendencies tool. The summary is pure so it can be tested; the
// loader fetches the league history from Sleeper.

import { roundBucket } from "@fantasy-labs/engine";
import { buildManagerNameLookup, fetchLeagueSeasonChain, fetchSleeperDraftPicks, fetchSleeperRosters, fetchSleeperUsers, type SleeperDraftPick } from "@/lib/sleeper";
import { fetchTransactions } from "@/lib/sleeperSeason";

const POSITIONS = ["QB", "RB", "WR", "TE", "K", "DEF"] as const;
type Bucket = "early" | "mid" | "late";
const BUCKETS: Bucket[] = ["early", "mid", "late"];

export type HistoryPick = {
  season: number;
  owner: string;
  round: number;
  pickNo: number;
  player: string;
  position: string | null;
  rookie: boolean;
  keeper: boolean;
};

export type HistoryTrade = {
  season: number;
  week: number;
  /** Owners (Sleeper user ids) on each side. */
  owners: string[];
  /** Per owner: players received and draft picks received / sent. */
  playersIn: Record<string, number>;
  picksIn: Record<string, number>;
  picksOut: Record<string, number>;
};

export type ManagerTendency = {
  owner: string;
  team: string;
  seasonsDrafted: number[];
  /** Share of picks by position in each round bucket (rounds 1-3, 4-8, 9+), with the league's share for comparison. */
  positionMix: Record<Bucket, { position: string; share: number; league: number }[]>;
  /** Plain-language habits that stand out against the league (e.g. "RB in rounds 1-3: 62% vs league 41%"). */
  standouts: string[];
  avgFirstRound: Partial<Record<(typeof POSITIONS)[number], number>>;
  rookieShare: number;
  leagueRookieShare: number;
  keepers: { season: number; player: string; position: string | null; round: number }[];
  trades: { count: number; picksReceived: number; picksSent: number; playersReceived: number; seasons: number[] };
};

const share = (n: number, d: number) => (d ? n / d : 0);
const r2 = (x: number) => Math.round(x * 100) / 100;

export function summarizeTendencies(
  picks: readonly HistoryPick[],
  trades: readonly HistoryTrade[],
  managers: { owner: string; team: string }[]
): ManagerTendency[] {
  const live = picks.filter((p) => !p.keeper && p.position);
  const leagueCounts: Record<Bucket, Record<string, number>> = { early: {}, mid: {}, late: {} };
  for (const p of live) leagueCounts[roundBucket(p.round)][p.position!] = (leagueCounts[roundBucket(p.round)][p.position!] ?? 0) + 1;
  const total = (c: Record<string, number>) => Object.values(c).reduce((a, b) => a + b, 0);
  const leagueRookieShare = share(live.filter((p) => p.rookie).length, live.length);

  // League average round of each manager's first pick at a position, to compare against.
  const firstRounds = (list: readonly HistoryPick[]) => {
    const out: Partial<Record<string, number[]>> = {};
    const bySeason = new Map<number, HistoryPick[]>();
    for (const p of list) bySeason.set(p.season, [...(bySeason.get(p.season) ?? []), p]);
    for (const season of bySeason.values())
      for (const pos of POSITIONS) {
        const first = season.filter((p) => p.position === pos).sort((a, b) => a.pickNo - b.pickNo)[0];
        if (first) (out[pos] ??= []).push(first.round);
      }
    return out;
  };
  const avg = (xs: number[] | undefined) => (xs?.length ? xs.reduce((a, b) => a + b, 0) / xs.length : undefined);
  const leagueFirst: Partial<Record<string, number[]>> = {};
  const owners = new Set(live.map((p) => p.owner));
  for (const o of owners) {
    const f = firstRounds(live.filter((p) => p.owner === o));
    for (const [pos, list] of Object.entries(f)) (leagueFirst[pos] ??= []).push(...(list ?? []));
  }

  return managers.map(({ owner, team }) => {
    const mine = live.filter((p) => p.owner === owner);
    const seasonsDrafted = [...new Set(mine.map((p) => p.season))].sort();
    const positionMix = {} as ManagerTendency["positionMix"];
    const standouts: string[] = [];
    for (const b of BUCKETS) {
      const counts: Record<string, number> = {};
      for (const p of mine) if (roundBucket(p.round) === b) counts[p.position!] = (counts[p.position!] ?? 0) + 1;
      const n = total(counts);
      const ln = total(leagueCounts[b]);
      positionMix[b] = POSITIONS.map((pos) => ({ position: pos, share: r2(share(counts[pos] ?? 0, n)), league: r2(share(leagueCounts[b][pos] ?? 0, ln)) })).filter((x) => x.share > 0 || x.league > 0.05);
      const label = b === "early" ? "rounds 1-3" : b === "mid" ? "rounds 4-8" : "rounds 9+";
      for (const pos of ["QB", "RB", "WR", "TE"]) {
        const mineShare = share(counts[pos] ?? 0, n);
        const lg = share(leagueCounts[b][pos] ?? 0, ln);
        // Only call out a gap that's big and backed by at least 4 picks in that bucket.
        if (n >= 4 && Math.abs(mineShare - lg) >= 0.15) standouts.push(`${pos} in ${label}: ${Math.round(mineShare * 100)}% of picks vs league ${Math.round(lg * 100)}%`);
      }
    }
    const firstMine = firstRounds(mine);
    const avgFirstRound: ManagerTendency["avgFirstRound"] = {};
    for (const pos of POSITIONS) {
      const a = avg(firstMine[pos]);
      if (a === undefined) continue;
      avgFirstRound[pos] = Math.round(a * 10) / 10;
      const lg = avg(leagueFirst[pos]);
      if (lg !== undefined && (pos === "QB" || pos === "TE") && Math.abs(a - lg) >= 2 && (firstMine[pos]?.length ?? 0) >= 2)
        standouts.push(`First ${pos} around round ${Math.round(a)} (league: round ${Math.round(lg)})`);
    }
    const rookieShare = share(mine.filter((p) => p.rookie).length, mine.length);
    if (mine.length >= 15 && Math.abs(rookieShare - leagueRookieShare) >= 0.08)
      standouts.push(`Rookies: ${Math.round(rookieShare * 100)}% of picks vs league ${Math.round(leagueRookieShare * 100)}%`);

    const myTrades = trades.filter((t) => t.owners.includes(owner));
    const tradeSummary = {
      count: myTrades.length,
      picksReceived: myTrades.reduce((s, t) => s + (t.picksIn[owner] ?? 0), 0),
      picksSent: myTrades.reduce((s, t) => s + (t.picksOut[owner] ?? 0), 0),
      playersReceived: myTrades.reduce((s, t) => s + (t.playersIn[owner] ?? 0), 0),
      seasons: [...new Set(myTrades.map((t) => t.season))].sort(),
    };
    if (tradeSummary.picksReceived - tradeSummary.picksSent >= 2) standouts.push(`Buys draft picks: got ${tradeSummary.picksReceived}, sent ${tradeSummary.picksSent}`);
    if (tradeSummary.picksSent - tradeSummary.picksReceived >= 2) standouts.push(`Sells draft picks for players: sent ${tradeSummary.picksSent}, got ${tradeSummary.picksReceived}`);

    return {
      owner,
      team,
      seasonsDrafted,
      positionMix,
      standouts,
      avgFirstRound,
      rookieShare: r2(rookieShare),
      leagueRookieShare: r2(leagueRookieShare),
      keepers: picks
        .filter((p) => p.keeper && p.owner === owner)
        .map((p) => ({ season: p.season, player: p.player, position: p.position, round: p.round }))
        .sort((a, b) => b.season - a.season),
      trades: tradeSummary,
    };
  });
}

type RawTrade = {
  type: string;
  status: string;
  roster_ids?: number[];
  adds: Record<string, number> | null;
  draft_picks?: { season: string; round: number; roster_id: number; previous_owner_id: number; owner_id: number }[] | null;
};

/** Loads the league's draft and trade history (up to `seasons` seasons) and summarizes every current manager. */
export async function loadManagerTendencies(sleeperLeagueId: string, seasons = 5) {
  const chain = await fetchLeagueSeasonChain(sleeperLeagueId, seasons);
  const picks: HistoryPick[] = [];
  const trades: HistoryTrade[] = [];
  const tradeSeasons = new Set(chain.slice(0, 2).map((l) => l.league_id));
  await Promise.all(
    chain.map(async (l) => {
      const [draft, rosters] = await Promise.all([fetchSleeperDraftPicks(l.league_id).catch(() => [] as SleeperDraftPick[]), fetchSleeperRosters(l.league_id).catch(() => [])]);
      const owner = new Map(rosters.map((r) => [r.roster_id, r.owner_id ?? `r${r.roster_id}`]));
      for (const p of draft) {
        const m = (p.metadata ?? {}) as SleeperDraftPick["metadata"] & { years_exp?: string | number };
        picks.push({
          season: Number(l.season),
          owner: owner.get(p.roster_id) ?? String(p.roster_id),
          round: p.round,
          pickNo: p.pick_no,
          player: `${m.first_name ?? ""} ${m.last_name ?? ""}`.trim(),
          position: m.position ?? null,
          rookie: String(m.years_exp ?? "") === "0",
          keeper: !!p.is_keeper,
        });
      }
      // Trades: this season and last (18 weekly calls each).
      if (!tradeSeasons.has(l.league_id)) return;
      const weeks = await Promise.all(Array.from({ length: 18 }, (_, i) => fetchTransactions(l.league_id, i + 1, true).then((tx) => ({ week: i + 1, tx: tx as unknown as RawTrade[] }))));
      for (const { week, tx } of weeks)
        for (const t of tx) {
          if (t.type !== "trade" || t.status !== "complete" || !t.roster_ids?.length) continue;
          const playersIn: Record<string, number> = {};
          const picksIn: Record<string, number> = {};
          const picksOut: Record<string, number> = {};
          const o = (rid: number) => owner.get(rid) ?? `r${rid}`;
          for (const rid of Object.values(t.adds ?? {})) playersIn[o(rid)] = (playersIn[o(rid)] ?? 0) + 1;
          for (const dp of t.draft_picks ?? []) {
            picksIn[o(dp.owner_id)] = (picksIn[o(dp.owner_id)] ?? 0) + 1;
            picksOut[o(dp.previous_owner_id)] = (picksOut[o(dp.previous_owner_id)] ?? 0) + 1;
          }
          trades.push({ season: Number(l.season), week, owners: t.roster_ids.map(o), playersIn, picksIn, picksOut });
        }
    })
  );
  const [users, rosters] = await Promise.all([fetchSleeperUsers(sleeperLeagueId), fetchSleeperRosters(sleeperLeagueId)]);
  const names = buildManagerNameLookup(users, rosters);
  const managers = rosters.filter((r) => r.owner_id).map((r) => ({ owner: r.owner_id as string, team: names[r.roster_id]?.name ?? `Team ${r.roster_id}`, rosterId: r.roster_id }));
  return { managers, tendencies: summarizeTendencies(picks, trades, managers), seasons: [...new Set(picks.map((p) => p.season))].sort() };
}
