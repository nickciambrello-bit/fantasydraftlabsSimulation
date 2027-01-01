// Backtest: does the Stash score pick better backup RBs than (a) the current
// pickup ranking on the RB tab and (b) simply adding the backup behind the
// best starter? (docs/backtests/stash-score.md)
//
//   python3 research/stash/crawl_seasons.py 2021 200      (real Sleeper leagues, per season)
//   python3 -I research/stash/build.py NFL_DIR SLEEPER_DIR /tmp/stash
//   STASH_DIR=/tmp/stash SLEEPER_STATS=/tmp/slp \
//     pnpm --filter @fantasy-labs/web exec vite-node scripts/backtest-stash.ts -- 2021 2022 2023 2024 2025 2026
//
// For every team-week in those leagues: each method picks one free-agent RB
// using only that week's roster, projections, depth chart and injury status
// (the Stash odds for season S are fit on seasons before S). Each pick is
// graded on what really happened over the next 6 weeks (or to the end of the
// league's regular season): the team's real roster each week plus the pickup,
// minus the cheapest drop, lineup set by that week's projections, scored with
// the players' real points in the league's scoring. The number is points
// added vs not making the move.

import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { resolve } from "node:path";
import {
  bestProjectedLineup,
  dropCosts,
  rankPickups,
  type PlayerRef,
  type WeekRoster,
  type WeeklyPlayer,
} from "@fantasy-labs/engine";
import { rankStash, type StarterState, type StashOdds } from "./stash-model";
import { statPoints } from "../lib/sleeperSeason";

type Team = { r: number; m: number | null; players: string[] };
type League = { scoring: Record<string, number>; slots: string[]; weeks: Team[][] };
type Data = { season: number; leagues: League[]; projections: Record<string, Record<string, { pos: string | null; s: Record<string, number> }>> };
type TeamWeek = { week: number; rb1: string | null; rb2: string | null; state: StarterState; opens: (number | null)[] };

const seasons = process.argv.slice(2).filter((a) => /^\d{4}$/.test(a)).map(Number);
const stashDir = process.env.STASH_DIR ?? "/tmp/stash";
const statsDir = process.env.SLEEPER_STATS ?? "/tmp/slp";
const maxLeagues = Number(process.env.MAX_LEAGUES ?? 1e9);
const HORIZON = 6;
const CANDIDATES = 30;

const teamWeeks: Record<string, TeamWeek[]> = JSON.parse(gunzipSync(readFileSync(`${stashDir}/team_weeks.json.gz`)).toString());
const fits: Record<string, StashOdds> = JSON.parse(readFileSync(`${stashDir}/fits.json`, "utf8"));
const playersDb: Record<string, { position?: string }> = JSON.parse(readFileSync(`${statsDir}/players.json`, "utf8"));

type Method = "current" | "topBackup" | "stash";
type Row = { season: number; league: number; week: number; gain: Record<Method, number>; picked: Record<Method, string | null>; starterSat: boolean | null; predSat: number | null; currentNet: number };
const rows: Row[] = [];

for (const season of seasons) {
  const data: Data = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, `../../../research/start-sit/data/${season}.json.gz`))).toString());
  const odds = fits[String(season)];
  const actualStats = new Map<number, Record<string, Record<string, number>>>();
  for (let w = 1; w <= 18; w++) {
    try {
      actualStats.set(w, JSON.parse(readFileSync(`${statsDir}/stats_${season}_${w}.json`, "utf8")));
    } catch {
      /* week not played */
    }
  }
  const tw = teamWeeks[String(season)] ?? [];
  const depthByWeek = new Map<number, TeamWeek[]>();
  for (const t of tw) depthByWeek.set(t.week, [...(depthByWeek.get(t.week) ?? []), t]);
  const posOf = (id: string) => data.projections["1"]?.[id]?.pos ?? playersDb[id]?.position ?? "?";

  data.leagues.slice(0, maxLeagues).forEach((L, li) => {
    const nWeeks = L.weeks.length;
    // League-scored projections and real points per week.
    const projCache = new Map<number, Map<string, number>>();
    const proj = (w: number) => {
      let m = projCache.get(w);
      if (!m) {
        m = new Map();
        for (const [id, p] of Object.entries(data.projections[String(w)] ?? {})) m.set(id, Math.max(0, statPoints(p.s, L.scoring, p.pos ?? "")));
        projCache.set(w, m);
      }
      return m;
    };
    const actCache = new Map<number, Map<string, number>>();
    const actual = (w: number, id: string) => {
      let m = actCache.get(w);
      if (!m) actCache.set(w, (m = new Map()));
      if (!m.has(id)) {
        const s = actualStats.get(w)?.[id];
        m.set(id, s ? statPoints(s, L.scoring, posOf(id)) : 0);
      }
      return m.get(id)!;
    };
    const benchSpots = L.slots.filter((s) => s !== "IR" && s !== "TAXI").length;

    for (let w = 2; w <= nWeeks; w++) {
      const teams = L.weeks[w - 1];
      const rostered = new Set(teams.flatMap((t) => t.players));
      const pw = proj(w);
      const horizon = Array.from({ length: Math.min(HORIZON, nWeeks - w + 1) }, (_, j) => w + j);
      // Only this week's projections were known; use them for every week ahead.
      const weeks: WeekRoster[] = horizon.map((week) => ({ week, projections: pw }));
      const freeRbs: PlayerRef[] = [...pw.entries()]
        .filter(([id, v]) => !rostered.has(id) && posOf(id) === "RB" && v > 0)
        .sort((a, b) => b[1] - a[1])
        .slice(0, CANDIDATES)
        .map(([id]) => ({ id, position: "RB" }));
      const starterBase = (id: string) => {
        for (let k = w; k >= 1; k--) {
          const v = proj(k).get(id) ?? 0;
          if (v >= 3) return v;
        }
        return 0;
      };
      const backups = (depthByWeek.get(w) ?? [])
        .filter((t) => t.rb1 && t.rb2 && !rostered.has(t.rb2))
        .map((t) => ({ player: { id: t.rb2!, position: "RB" }, starterId: t.rb1!, starterState: t.state, starterBase: starterBase(t.rb1!), opens: t.opens }));
      if (!backups.length || !freeRbs.length) continue;
      const backupIds = new Set(backups.map((b) => b.player.id));
      const topBackup = [...backups].sort((a, b) => b.starterBase - a.starterBase)[0];

      for (const me of teams) {
        const roster: PlayerRef[] = me.players.map((id) => ({ id, position: posOf(id) })).filter((p) => p.position !== "?");
        if (roster.length < 8) continue;
        const rosterFull = me.players.length >= benchSpots;
        // One drop for every method: the player worth least to this lineup now.
        // Players out this week (projection ~0 but a regular before) aren't dropped: their value is in later weeks.
        const droppable = roster.filter((p) => !((pw.get(p.id) ?? 0) < 1 && starterBase(p.id) >= 5));
        const drop = rosterFull ? dropCosts(droppable, weeks, L.slots)[0]?.player.id ?? null : null;
        const cur = rankPickups(roster, freeRbs, weeks, L.slots, { rosterFull: false, includeAll: true, limit: 1 })[0];
        const current = cur?.player.id ?? null;
        const dropLost = drop ? dropCosts(roster, weeks, L.slots).find((d) => d.player.id === drop)?.pointsLost ?? 0 : 0;
        // VARIANT=backups ranks only backups; default ranks every free RB, with upside counted for backups.
        const pool = process.env.VARIANT === "backups" ? backups : [...backups, ...freeRbs.filter((f) => !backupIds.has(f.id)).map((player) => ({ player, starterId: null, starterState: "healthy" as StarterState }))];
        const top = rankStash(roster, pool, weeks, L.slots, { rosterFull: false, limit: 1, odds })[0];
        const stash = top?.player.id ?? null;
        const picked: Record<Method, string | null> = { current, topBackup: topBackup.player.id, stash };

        const realized = (pick: string | null) => {
          if (!pick) return 0;
          let gain = 0;
          for (const t of horizon) {
            const team = L.weeks[t - 1].find((x) => x.r === me.r);
            if (!team) continue;
            const pt = proj(t);
            const lineupPts = (ids: string[]) => {
              const players: WeeklyPlayer[] = ids.map((id) => ({ id, position: posOf(id), projection: pt.get(id) ?? 0 }));
              return bestProjectedLineup(players, L.slots).reduce((s, slot) => s + (slot.player ? actual(t, slot.player.id) : 0), 0);
            };
            const without = team.players;
            const withIds = [...new Set([...without.filter((id) => id !== drop), pick])];
            gain += lineupPts(withIds) - lineupPts(without);
          }
          return gain;
        };
        const stashRow = backups.find((b) => b.player.id === stash);
        rows.push({
          season,
          league: li,
          week: w,
          gain: { current: realized(current), topBackup: realized(topBackup.player.id), stash: realized(stash) },
          picked,
          starterSat: stashRow ? stashRow.opens.slice(1, horizon.length).some((x) => x === 1) : null,
          predSat: stashRow ? top.chanceAnyWeek : null,
          currentNet: (cur?.pointsAdded ?? 0) - dropLost,
        });
      }
    }
    if (li % 25 === 0) console.error(`${season}: league ${li + 1}/${data.leagues.length}, ${rows.length} decisions`);
  });
}

if (process.env.ROWS_OUT) writeFileSync(process.env.ROWS_OUT, JSON.stringify(rows));

// ---------------------------------------------------------------- report
const r2 = (n: number) => Math.round(n * 100) / 100;
function bootstrapDiff(list: Row[], a: Method, b: Method, n = 1000) {
  // Resample leagues (decisions in one league-season are not independent).
  const byLeague = new Map<string, number[]>();
  for (const r of list) {
    const k = `${r.season}|${r.league}`;
    byLeague.set(k, [...(byLeague.get(k) ?? []), r.gain[a] - r.gain[b]]);
  }
  const groups = [...byLeague.values()];
  let seed = 7;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
  const means: number[] = [];
  for (let i = 0; i < n; i++) {
    let s = 0, c = 0;
    for (let g = 0; g < groups.length; g++) {
      const grp = groups[Math.floor(rand() * groups.length)];
      for (const x of grp) { s += x; c++; }
    }
    means.push(s / Math.max(1, c));
  }
  means.sort((x, y) => x - y);
  const mean = list.reduce((s, r) => s + r.gain[a] - r.gain[b], 0) / Math.max(1, list.length);
  return { mean: r2(mean), lo: r2(means[Math.floor(n * 0.05)]), hi: r2(means[Math.floor(n * 0.95)]) };
}
const summary = (list: Row[]) => {
  const avg = (m: Method) => r2(list.reduce((s, r) => s + r.gain[m], 0) / Math.max(1, list.length));
  return {
    decisions: list.length,
    leagues: new Set(list.map((r) => `${r.season}|${r.league}`)).size,
    avgGain: { current: avg("current"), topBackup: avg("topBackup"), stash: avg("stash") },
    stashVsCurrent: bootstrapDiff(list, "stash", "current"),
    stashVsTopBackup: bootstrapDiff(list, "stash", "topBackup"),
    samePickAsCurrent: r2(list.filter((r) => r.picked.stash === r.picked.current).length / Math.max(1, list.length)),
    samePickAsTopBackup: r2(list.filter((r) => r.picked.stash === r.picked.topBackup).length / Math.max(1, list.length)),
    // Stash picks that were backups: predicted vs real chance the starter sat a later week in the window.
    backupPicks: list.filter((r) => r.starterSat !== null).length,
    predictedSat: r2(list.reduce((s, r) => s + (r.predSat ?? 0), 0) / Math.max(1, list.filter((r) => r.predSat !== null).length)),
    actualSat: r2(list.filter((r) => r.starterSat).length / Math.max(1, list.filter((r) => r.starterSat !== null).length)),
  };
};
const out: Record<string, unknown> = {};
for (const s of seasons) {
  out[s] = summary(rows.filter((r) => r.season === s));
  // The case the Stash tab is for: no free RB adds projected points after the drop, so the All list shows no RB.
  out[`${s} nothing-helps`] = summary(rows.filter((r) => r.season === s && r.currentNet <= 0.05));
}
out.all = summary(rows);
out["all nothing-helps"] = summary(rows.filter((r) => r.currentNet <= 0.05));
console.log(JSON.stringify(out, null, 1));
