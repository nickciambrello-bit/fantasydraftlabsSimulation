// Daily projection snapshot (runs from the same daily cron as the ledger).
// Saves, on the day they were current, the market's numbers (Sleeper ADP and
// Sleeper's projections) and our own projections, into the private table
// projection_snapshots (supabase/projection-snapshots.sql). Grading later uses
// only snapshots taken before a draft or kickoff, so nothing that was revised
// afterwards can leak into the grade.
//
// Preseason (June to the first game): season-long numbers + ADP, every day.
// Regular season: this week's numbers, every day until the week's games.
// Sleeper's numbers are stored for our own grading only and never shown publicly.

import { ourProjections } from "@fantasy-labs/engine/our-projections";
import type { SupabaseClient } from "@supabase/supabase-js";
import { currentWeek, fetchNflState, fetchWeekProjections } from "../sleeperSeason";

const POSITIONS = ["QB", "RB", "WR", "TE", "K", "DEF"];
const ADP_KEYS = ["adp_half_ppr", "adp_ppr", "adp_std", "adp_2qb"];

type Row = { taken_on: string; season: number; kind: "preseason" | "week"; week: number; sleeper_id: string; source: string; value: Record<string, unknown> };

const line = (st: Record<string, number> | undefined) => [st?.pts_std ?? 0, st?.rec ?? 0, st?.pass_td ?? 0].map((x) => Math.round(x * 100) / 100);

async function fetchSeasonMarket(season: number) {
  const q = POSITIONS.map((p) => `position[]=${p}`).join("&");
  const res = await fetch(`https://api.sleeper.com/projections/nfl/${season}?season_type=regular&${q}`, { cache: "no-store" });
  if (!res.ok) throw new Error("Could not load Sleeper's season projections.");
  return (await res.json()) as { player_id: string; stats?: Record<string, number> }[];
}

export type ProjectionSnapshotResult = { kind: string; season: number; week: number; saved: number; skipped?: string };

export async function snapshotProjections(admin: SupabaseClient, now = new Date()): Promise<ProjectionSnapshotResult> {
  const state = await fetchNflState();
  const season = Number(state.season);
  const takenOn = now.toISOString().slice(0, 10);
  const month = now.getUTCMonth() + 1;
  const rows: Row[] = [];
  const ours = ourProjections.season === season ? ourProjections : null;

  if (state.season_type === "regular") {
    const week = currentWeek(state, now);
    const sleeper = await fetchWeekProjections(season, week);
    for (const [pid, p] of sleeper) {
      if (!["QB", "RB", "WR", "TE"].includes(p.position) || !(p.stats?.pts_std > 0)) continue;
      rows.push({ taken_on: takenOn, season, kind: "week", week, sleeper_id: pid, source: "sleeper_proj", value: { line: line(p.stats) } });
    }
    if (ours?.week?.week === week) {
      for (const [pid, p] of Object.entries(ours.players)) {
        if (p.week) rows.push({ taken_on: takenOn, season, kind: "week", week, sleeper_id: pid, source: "ours", value: { ...p.week, model: ours.model, built: ours.generated_at } });
      }
    }
  } else if (month >= 6 && month <= 9) {
    for (const r of await fetchSeasonMarket(season)) {
      const st = r.stats ?? {};
      const adp = Object.fromEntries(ADP_KEYS.filter((k) => typeof st[k] === "number" && st[k] < 999).map((k) => [k, st[k]]));
      if (Object.keys(adp).length) rows.push({ taken_on: takenOn, season, kind: "preseason", week: 0, sleeper_id: r.player_id, source: "sleeper_adp", value: adp });
      if ((st.pts_std ?? 0) > 0) rows.push({ taken_on: takenOn, season, kind: "preseason", week: 0, sleeper_id: r.player_id, source: "sleeper_proj", value: { line: line(st) } });
    }
    if (ours) {
      for (const [pid, p] of Object.entries(ours.players)) {
        rows.push({ taken_on: takenOn, season, kind: "preseason", week: 0, sleeper_id: pid, source: "ours", value: { ...p.season, model: ours.model, built: ours.generated_at } });
      }
    }
  } else {
    return { kind: "none", season, week: 0, saved: 0, skipped: "offseason" };
  }

  let saved = 0;
  for (let i = 0; i < rows.length; i += 500) {
    const chunk = rows.slice(i, i + 500);
    const { error } = await admin.from("projection_snapshots").upsert(chunk, { onConflict: "taken_on,season,kind,week,sleeper_id,source" });
    if (error) return { kind: rows[0]?.kind ?? "none", season, week: rows[0]?.week ?? 0, saved, skipped: `not saved: ${error.message}` };
    saved += chunk.length;
  }
  return { kind: rows[0]?.kind ?? "none", season, week: rows[0]?.week ?? 0, saved };
}
