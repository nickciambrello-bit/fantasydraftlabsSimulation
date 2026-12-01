// Saving predictions to the ledger (table prediction_log, see
// supabase/prediction-ledger.sql). Logging never breaks a page or a tool: if
// the table isn't there yet or the insert fails, the call is simply not saved.

import type { SupabaseClient } from "@supabase/supabase-js";

export type LedgerTool = "matchup" | "start_sit" | "player_points" | "playoff_odds" | "title_odds" | "waiver_add" | "faab_bid" | "trade";
export type LedgerSource = "web" | "connector" | "schedule";

export type Prediction = {
  tool: LedgerTool;
  sleeperLeagueId: string;
  season: number;
  week: number;
  subject: string;
  label?: string | null;
  /** Probability 0-1 for yes/no calls. */
  prob?: number | null;
  /** Points for point calls. */
  expected?: number | null;
  details?: Record<string, unknown>;
};

export type LedgerRow = {
  id?: string;
  created_at?: string;
  user_id: string | null;
  source: LedgerSource;
  tool: LedgerTool;
  sleeper_league_id: string;
  season: number;
  week: number;
  subject: string;
  label: string | null;
  prob: number | null;
  expected: number | null;
  details: Record<string, unknown>;
  snapshot_key: string | null;
  actual?: number | null;
  happened?: boolean | null;
  outcome?: Record<string, unknown> | null;
  scored_at?: string | null;
};

const round = (n: number | null | undefined, d = 4) => (n === null || n === undefined || !Number.isFinite(n) ? null : Math.round(n * 10 ** d) / 10 ** d);

/** Key for "one row per person, tool, subject and day": repeat views the same day update the row. */
export function dailyKey(userId: string | null, source: LedgerSource, p: Prediction, day = new Date().toISOString().slice(0, 10)): string {
  return [source, userId ?? "-", p.tool, p.sleeperLeagueId, p.season, p.week, p.subject, day].join("|");
}

/** Key for the scheduled snapshot: one row per league, week, tool and subject. */
export function weeklyKey(p: Prediction): string {
  return ["schedule", p.tool, p.sleeperLeagueId, p.season, p.week, p.subject].join("|");
}

export function toRow(userId: string | null, source: LedgerSource, p: Prediction, key: string): LedgerRow {
  return {
    user_id: userId,
    source,
    tool: p.tool,
    sleeper_league_id: p.sleeperLeagueId,
    season: p.season,
    week: p.week,
    subject: p.subject,
    label: p.label ?? null,
    prob: round(p.prob),
    expected: round(p.expected, 2),
    details: p.details ?? {},
    snapshot_key: key,
  };
}

async function withTimeout<T>(work: PromiseLike<T>, ms: number): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<null>((resolve) => (timer = setTimeout(() => resolve(null), ms)));
  try {
    return await Promise.race([Promise.resolve(work), timeout]);
  } finally {
    clearTimeout(timer);
  }
}

/** Saves rows, 500 at a time; returns how many were saved. Errors are logged, never thrown. */
export async function upsertRows(supabase: SupabaseClient, rows: LedgerRow[], timeoutMs = 4000): Promise<number> {
  let saved = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    try {
      const res = await withTimeout(supabase.from("prediction_log").upsert(chunk, { onConflict: "snapshot_key" }), timeoutMs);
      if (res && !res.error) saved += chunk.length;
      else if (res?.error) console.warn("prediction ledger:", res.error.message);
    } catch (e) {
      console.warn("prediction ledger:", (e as Error).message);
    }
  }
  return saved;
}

/** Saves predictions a person just saw (a page in the app or a connector answer). */
export async function logPredictions(
  supabase: SupabaseClient,
  userId: string,
  source: "web" | "connector",
  predictions: Prediction[]
): Promise<void> {
  if (!predictions.length) return;
  const seen = new Set<string>();
  const rows: LedgerRow[] = [];
  for (const p of predictions) {
    const key = dailyKey(userId, source, p);
    if (seen.has(key)) continue;
    seen.add(key);
    rows.push(toRow(userId, source, p, key));
  }
  await upsertRows(supabase, rows, 2500);
}
