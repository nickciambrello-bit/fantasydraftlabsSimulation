// Backtest: does the "most likely to WIN" lineup beat the "most projected
// points" lineup on real fantasy weeks? (docs/backtests/start-sit-strategy.md)
//
//   python3 research/start-sit/crawl.py 2025 400     (real Sleeper leagues' weekly matchups)
//   pnpm --filter @fantasy-labs/web exec vite-node scripts/backtest-start-sit.ts -- 2024 2025
//
// For every team-week: both lineups come from the team's roster that week and
// Sleeper's projections; the opponent's real starters set the matchup. Each
// lineup is graded with what its players actually scored against the
// opponent's actual score. Only weeks where the two lineups differ can change
// a result, so those are counted separately.

import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { resolve } from "node:path";
import { bestProjectedLineup, startSitAdvice, swapStyle, type WeeklyPlayer } from "@fantasy-labs/engine";
import { statPoints } from "../lib/sleeperSeason";

type Team = { r: number; m: number | null; pts: number | null; players: string[]; starters: string[]; pp: Record<string, number> };
type League = { scoring: Record<string, number>; slots: string[]; weeks: Team[][] };
type Data = { season: number; leagues: League[]; projections: Record<string, Record<string, { pos: string | null; s: Record<string, number> }>> };

const seasons = process.argv.slice(2).filter((a) => /^\d{4}$/.test(a)).map(Number);
const sims = Number(process.env.SIMS ?? 2000);
const maxLeagues = Number(process.env.MAX_LEAGUES ?? 1e9);
// SHARD=i/n runs every n-th league (for parallel runs); ROWS_OUT=file saves raw rows to merge with --merge.
const [shard, shards] = (process.env.SHARD ?? "0/1").split("/").map(Number);

type Row = { season: number; stance: string; differs: boolean; winMax: number; winRec: number; ptsMax: number; ptsRec: number; predMax: number; predRec: number; styles: string[] };
const rows: Row[] = [];

for (const season of seasons) {
  const data: Data = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, `../../../research/start-sit/data/${season}.json.gz`))).toString());
  const leagues = data.leagues.slice(0, maxLeagues);
  leagues.forEach((L, li) => {
    if (li % shards !== shard) return;
    L.weeks.forEach((teams, wi) => {
      const proj = data.projections[String(wi + 1)] ?? {};
      const player = (id: string): WeeklyPlayer => {
        const p = proj[id];
        return { id, position: p?.pos ?? "?", projection: p ? Math.max(0, statPoints(p.s, L.scoring, p.pos ?? "")) : 0 };
      };
      for (const me of teams) {
        if (!me.m || me.pts === null) continue;
        const opp = teams.find((t) => t.m === me.m && t.r !== me.r);
        if (!opp || opp.pts === null || !(me.pts > 0) || !(opp.pts > 0) || !opp.starters.length) continue;
        const roster = me.players.map(player).filter((p) => p.position !== "?");
        if (roster.length < 8) continue;
        const oppStarters = opp.starters.map(player);
        const maxIds = bestProjectedLineup(roster, L.slots).flatMap((s) => (s.player ? [s.player.id] : []));
        const advice = startSitAdvice(roster, L.slots, oppStarters, { sims, seed: `${season}|${li}|${wi}|${me.r}` });
        const recIds = advice.lineup.flatMap((s) => (s.player ? [s.player.id] : []));
        const actual = (ids: string[]) => ids.reduce((s, id) => s + (me.pp[id] ?? 0), 0);
        const ptsMax = actual(maxIds), ptsRec = actual(recIds);
        const res = (x: number) => (x > opp.pts! ? 1 : x < opp.pts! ? 0 : 0.5);
        rows.push({
          season,
          stance: advice.stance,
          differs: recIds.some((id) => !maxIds.includes(id)),
          winMax: res(ptsMax),
          winRec: res(ptsRec),
          ptsMax,
          ptsRec,
          predMax: advice.projectedLineupWinPct,
          predRec: advice.winPct,
          styles: advice.changes.map((c) => swapStyle(c.out, c.in)),
        });
      }
    });
    if (li % 25 === 0) console.error(`${season}: league ${li + 1}/${leagues.length}, ${rows.length} team-weeks`);
  });
}

if (process.env.ROWS_OUT) writeFileSync(process.env.ROWS_OUT, JSON.stringify(rows));
const merge = process.argv.indexOf("--merge");
if (merge >= 0) for (const f of process.argv.slice(merge + 1)) rows.push(...(JSON.parse(readFileSync(f, "utf8")) as Row[]));

const r2 = (n: number) => Math.round(n * 100) / 100;
function summary(list: Row[]) {
  const d = list.filter((x) => x.differs);
  const n = d.length;
  const diffs = d.map((x) => x.winRec - x.winMax);
  const mean = n ? diffs.reduce((a, b) => a + b, 0) / n : 0;
  const sd = n > 1 ? Math.sqrt(diffs.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1)) : 0;
  return {
    teamWeeks: list.length,
    lineupsDiffer: n,
    winsMaxLineup: r2(d.reduce((a, x) => a + x.winMax, 0)),
    winsWinLineup: r2(d.reduce((a, x) => a + x.winRec, 0)),
    flippedToWin: d.filter((x) => x.winRec > x.winMax).length,
    flippedToLoss: d.filter((x) => x.winRec < x.winMax).length,
    extraWinsPer100Differing: r2(mean * 100),
    se: r2((sd / Math.sqrt(Math.max(1, n))) * 100),
    pointsPerDifferingWeek: r2(n ? d.reduce((a, x) => a + x.ptsRec - x.ptsMax, 0) / n : 0),
    predictedGainPct: r2(n ? d.reduce((a, x) => a + x.predRec - x.predMax, 0) / n : 0),
  };
}
const out: Record<string, unknown> = { sims, all: summary(rows) };
for (const s of [...new Set(rows.map((x) => x.season))]) out[String(s)] = summary(rows.filter((x) => x.season === s));
for (const st of ["underdog", "close", "favored"]) out[st] = summary(rows.filter((x) => x.stance === st));
const styleCounts: Record<string, number> = {};
for (const x of rows) for (const s of x.styles) styleCounts[`${x.stance}:${s}`] = (styleCounts[`${x.stance}:${s}`] ?? 0) + 1;
out.changeStyles = styleCounts;
console.log(JSON.stringify(out, null, 2));
