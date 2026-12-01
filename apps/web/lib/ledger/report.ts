// The app's track record, from the scored ledger: plain-language grades for
// each kind of call. Used by the Track record page and the Claude connector.

import { brierScore, calibrationTable, pointErrors, type CalibrationRow, type PointErrorRow, type ProbCall } from "@fantasy-labs/engine";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { LedgerRow } from "./log";

export type ProbGrade = {
  calls: number;
  /** Average squared miss: 0 = perfect, 0.25 = coin flip. */
  brier: number | null;
  /** Share of calls where the side we favored happened. */
  favoriteRight: number | null;
  calibration: CalibrationRow[];
};

export type TrackRecord = {
  matchups: ProbGrade & { byWeek: { week: number; calls: number; favoriteRight: number }[] };
  projections: PointErrorRow[];
  startSit: { teamWeeks: number; differed: number; recommendedBetter: number; avgGain: number | null; followedWinRate: number | null };
  waivers: { calls: number; projectedAvg: number | null; actualAvg: number | null };
  faab: { claimed: number; won50: number | null; won75: number | null; won90: number | null };
  playoffOdds: ProbGrade;
  titleOdds: ProbGrade;
  yourCalls: { total: number; scored: number; byTool: Record<string, number> };
  pending: number;
};

const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

function probGrade(calls: ProbCall[]): ProbGrade {
  const decided = calls.filter((c) => c.p !== 0.5);
  return {
    calls: calls.length,
    brier: calls.length ? brierScore(calls) : null,
    favoriteRight: decided.length ? decided.filter((c) => (c.p > 0.5) === c.happened).length / decided.length : null,
    calibration: calibrationTable(calls),
  };
}

const probCalls = (rows: LedgerRow[]): ProbCall[] =>
  rows.filter((r) => r.prob !== null && r.happened !== null && r.happened !== undefined).map((r) => ({ p: Number(r.prob), happened: !!r.happened }));

/**
 * Grades come from the scheduled snapshot (the same calls for every team, every
 * week), so they aren't skewed by which pages people happened to open.
 * Waivers and FAAB are only made when someone asks, so those use every row.
 */
export function summarizeLedger(rows: LedgerRow[]): TrackRecord {
  const scored = rows.filter((r) => r.scored_at);
  const sched = scored.filter((r) => r.source === "schedule");
  const by = (tool: string, list = sched) => list.filter((r) => r.tool === tool);

  const matchupRows = by("matchup").filter((r) => r.happened !== null && r.happened !== undefined);
  const weeks = [...new Set(matchupRows.map((r) => r.week))].sort((a, b) => a - b);
  const matchups = {
    ...probGrade(probCalls(matchupRows)),
    byWeek: weeks.map((week) => {
      const g = probGrade(probCalls(matchupRows.filter((r) => r.week === week)));
      return { week, calls: g.calls, favoriteRight: g.favoriteRight ?? 0 };
    }),
  };

  const projections = pointErrors(
    by("player_points")
      .filter((r) => r.expected !== null && r.actual !== null && r.actual !== undefined)
      .map((r) => ({ position: String(r.details?.position ?? "?"), projected: Number(r.expected), actual: Number(r.actual) }))
  );

  const ss = by("start_sit").filter((r) => r.outcome && typeof r.outcome.recommendedPoints === "number" && typeof r.outcome.startedPoints === "number");
  const differed = ss.filter((r) => {
    const rec = (r.details?.recommended ?? []) as string[];
    const set = (r.details?.set ?? []) as string[];
    return set.length > 0 && rec.some((id) => !set.includes(id));
  });
  const gains = differed.map((r) => Number(r.outcome!.recommendedPoints) - Number(r.outcome!.startedPoints));
  const followed = ss.filter((r) => r.outcome!.followed && r.happened !== null && r.happened !== undefined);

  const waiverRows = by("waiver_add", scored).filter((r) => r.actual !== null && r.actual !== undefined);
  const faabRows = by("faab_bid", scored).filter((r) => typeof r.actual === "number");
  const beat = (key: string) => {
    const list = faabRows.filter((r) => typeof (r.details?.bids as Record<string, number> | undefined)?.[key] === "number");
    return list.length ? list.filter((r) => (r.details!.bids as Record<string, number>)[key] > Number(r.actual)).length / list.length : null;
  };

  const mine = rows.filter((r) => r.source !== "schedule");
  const byTool: Record<string, number> = {};
  for (const r of mine) byTool[r.tool] = (byTool[r.tool] ?? 0) + 1;

  return {
    matchups,
    projections,
    startSit: {
      teamWeeks: ss.length,
      differed: differed.length,
      recommendedBetter: gains.filter((g) => g > 0).length,
      avgGain: mean(gains),
      followedWinRate: followed.length ? followed.filter((r) => r.happened).length / followed.length : null,
    },
    waivers: {
      calls: waiverRows.length,
      projectedAvg: mean(waiverRows.map((r) => Number(r.expected ?? 0))),
      actualAvg: mean(waiverRows.map((r) => Number(r.actual))),
    },
    faab: { claimed: faabRows.length, won50: beat("50"), won75: beat("75"), won90: beat("90") },
    playoffOdds: probGrade(probCalls(by("playoff_odds"))),
    titleOdds: probGrade(probCalls(by("title_odds"))),
    yourCalls: { total: mine.length, scored: mine.filter((r) => r.scored_at).length, byTool },
    pending: rows.filter((r) => !r.scored_at && r.tool !== "trade").length,
  };
}

/** Every saved row for a league and season (pages through Supabase's 1,000-row limit). */
export async function loadLedger(
  client: SupabaseClient,
  sleeperLeagueId: string,
  season: number
): Promise<LedgerRow[]> {
  const out: LedgerRow[] = [];
  for (let page = 0; page < 30; page++) {
    const { data, error } = await client
      .from("prediction_log")
      .select("*")
      .eq("sleeper_league_id", sleeperLeagueId)
      .eq("season", season)
      .order("id")
      .range(page * 1000, page * 1000 + 999);
    if (error || !data?.length) break;
    out.push(...(data as LedgerRow[]));
    if (data.length < 1000) break;
  }
  return out;
}
