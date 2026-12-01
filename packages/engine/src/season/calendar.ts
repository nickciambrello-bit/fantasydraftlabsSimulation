// Which NFL week the app should be working on.
//
// Sleeper's own "display week" only moves to the next week on Wednesday, so on
// Tuesday the app kept showing a week that was already over. The NFL week runs
// Thursday to Monday, so as soon as Monday night's game is over (we call it
// Tuesday 09:00 UTC, which is 4-5am Eastern and covers late finishes) the
// upcoming week is the one that matters.

export type NflStateLike = {
  week?: number | null;
  display_week?: number | null;
  season_type?: string | null;
  /** Thursday of week 1, e.g. "2026-09-10". */
  season_start_date?: string | null;
};

const DAY = 86_400_000;
const REGULAR_SEASON_WEEKS = 18;

function seasonStart(state: NflStateLike): number | null {
  const s = state.season_start_date;
  if (!s || !/^\d{4}-\d{2}-\d{2}/.test(s)) return null;
  const t = Date.parse(`${s.slice(0, 10)}T00:00:00Z`);
  return Number.isFinite(t) ? t : null;
}

/** Week number from the calendar alone (week 1 until the Tuesday after the opener, and so on). */
export function calendarWeek(state: NflStateLike, now: Date = new Date()): number | null {
  const start = seasonStart(state);
  if (start === null) return null;
  // Week w is current from the Tuesday 09:00 UTC that ends week w-1 until the next one.
  const sinceFirstRollover = now.getTime() - (start + 5 * DAY + 9 * 3_600_000);
  return Math.max(1, Math.floor(sinceFirstRollover / (7 * DAY)) + 2);
}

/**
 * The week to show: Sleeper's week, moved forward to the next week once the
 * current week's games are over. Never more than one week past Sleeper, and
 * never past the last regular-season week.
 */
export function currentFantasyWeek(state: NflStateLike, now: Date = new Date()): number {
  const sleeper = Math.max(1, state.display_week || 0, state.week || 0);
  if ((state.season_type ?? "regular") !== "regular") return sleeper;
  const byDate = calendarWeek(state, now);
  if (byDate === null || byDate <= sleeper) return sleeper;
  return Math.min(sleeper + 1, byDate, REGULAR_SEASON_WEEKS);
}

/**
 * When a week's first game can start: Thursday 16:00 UTC (covers Thanksgiving
 * and the early international games). Predictions saved after this may have
 * seen some of that week's results.
 */
export function weekLockTime(state: NflStateLike, week: number): Date | null {
  const start = seasonStart(state);
  if (start === null) return null;
  return new Date(start + (week - 1) * 7 * DAY + 16 * 3_600_000);
}
