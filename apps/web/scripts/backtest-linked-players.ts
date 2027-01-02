// Backtest: do win odds get more accurate when teammates' and opponents' weeks are linked in the
// matchup sim? (docs/backtests/linked-players.md)
//
//   python3 research/start-sit/crawl.py 2025 300          (real Sleeper leagues' weekly matchups; 2021-2025)
//   python3 research/linked-players/fetch.py games.csv    (Sleeper projections + results, for the links)
//   python3 research/linked-players/measure.py games.csv --exclude 2025 --links links-no-2025.json   (one per season)
//   LINKS_DIR=dir pnpm --filter @fantasy-labs/web exec vite-node scripts/backtest-linked-players.ts -- 2021 2022 2023 2024 2025
//
// For every real matchup: both teams' actual starters, Sleeper's projections in the league's
// scoring, win odds from the sim with players drawn on their own (today) and linked (new), graded
// on who actually won. The links used for a season are measured WITHOUT that season's games.
// LINEUPS=n also runs start/sit advice both ways on every n-th team-week and grades the lineups.

import { readFileSync, writeFileSync } from "node:fs";
import { gunzipSync } from "node:zlib";
import { resolve } from "node:path";
import { linkBetween, setLinkedPlayers, simulateMatchup, startSitAdvice, type LinkTable, type WeeklyPlayer } from "@fantasy-labs/engine";
import { statPoints } from "../lib/sleeperSeason";

type Team = { r: number; m: number | null; pts: number | null; players: string[]; starters: string[]; pp: Record<string, number> };
type League = { scoring: Record<string, number>; slots: string[]; weeks: Team[][] };
type Proj = { pos: string | null; s: Record<string, number>; t?: string | null; o?: string | null };
type Data = { season: number; leagues: League[]; projections: Record<string, Record<string, Proj>> };

const seasons = process.argv.slice(2).filter((a) => /^\d{4}$/.test(a)).map(Number);
const sims = Number(process.env.SIMS ?? 2000);
const linksDir = process.env.LINKS_DIR ?? "/tmp/links";
const lineupEvery = Number(process.env.LINEUPS ?? 0);
const [shard, shards] = (process.env.SHARD ?? "0/1").split("/").map(Number);

type Row = { season: number; won: number; pInd: number; pLink: number; links: number };
type LineupRow = { season: number; differs: boolean; winInd: number; winLink: number; ptsInd: number; ptsLink: number };
const rows: Row[] = [];
const lineupRows: LineupRow[] = [];

for (const season of seasons) {
  const data: Data = JSON.parse(gunzipSync(readFileSync(resolve(__dirname, `../../../research/start-sit/data/${season}.json.gz`))).toString());
  const links: LinkTable = JSON.parse(readFileSync(`${linksDir}/links-no-${season}.json`, "utf8"));
  data.leagues.forEach((L, li) => {
    if (li % shards !== shard) return;
    L.weeks.forEach((teams, wi) => {
      const proj = data.projections[String(wi + 1)] ?? {};
      const player = (id: string): WeeklyPlayer => {
        const p = proj[id];
        return { id, position: p?.pos ?? "?", projection: p ? Math.max(0, statPoints(p.s, L.scoring, p.pos ?? "")) : 0, team: p?.t ?? null, opponent: p?.o ?? null };
      };
      for (const me of teams) {
        if (!me.m || me.pts === null) continue;
        const opp = teams.find((t) => t.m === me.m && t.r !== me.r);
        if (!opp || opp.pts === null || !(me.pts > 0) || !(opp.pts > 0) || !me.starters.length || !opp.starters.length) continue;
        const seed = `${season}|${li}|${wi}|${me.r}`;
        const oppStarters = opp.starters.map(player).filter((p) => p.position !== "?");
        if (me.r < opp.r) {
          const mine = me.starters.map(player).filter((p) => p.position !== "?");
          setLinkedPlayers(false);
          const ind = simulateMatchup(mine, oppStarters, { sims, seed });
          setLinkedPlayers(true, links);
          const link = simulateMatchup(mine, oppStarters, { sims, seed });
          const all = [...mine, ...oppStarters];
          let n = 0;
          for (let i = 0; i < all.length; i++) for (let j = i + 1; j < all.length; j++) if (Math.abs(linkBetween(all[i], all[j], links)) >= 0.15) n++;
          rows.push({ season, won: me.pts > opp.pts ? 1 : me.pts < opp.pts ? 0 : 0.5, pInd: ind.winPct / 100, pLink: link.winPct / 100, links: n });
        }
        if (lineupEvery && (li * 100 + wi * 13 + me.r) % lineupEvery === 0) {
          const roster = me.players.map(player).filter((p) => p.position !== "?");
          if (roster.length < 8) continue;
          const ids = (a: ReturnType<typeof startSitAdvice>) => a.lineup.flatMap((s) => (s.player ? [s.player.id] : []));
          setLinkedPlayers(false);
          const a = ids(startSitAdvice(roster, L.slots, oppStarters, { sims, seed }));
          setLinkedPlayers(true, links);
          const b = ids(startSitAdvice(roster, L.slots, oppStarters, { sims, seed }));
          const pts = (x: string[]) => x.reduce((s, id) => s + (me.pp[id] ?? 0), 0);
          const res = (x: number) => (x > opp.pts! ? 1 : x < opp.pts! ? 0 : 0.5);
          lineupRows.push({ season, differs: b.some((id) => !a.includes(id)), winInd: res(pts(a)), winLink: res(pts(b)), ptsInd: pts(a), ptsLink: pts(b) });
        }
      }
    });
    if (li % 25 === 0) console.error(`${season}: league ${li + 1}/${data.leagues.length}, ${rows.length} matchups`);
  });
}
setLinkedPlayers(false);

if (process.env.ROWS_OUT) writeFileSync(process.env.ROWS_OUT, JSON.stringify({ rows, lineupRows }));
const merge = process.argv.indexOf("--merge");
if (merge >= 0)
  for (const f of process.argv.slice(merge + 1)) {
    const x = JSON.parse(readFileSync(f, "utf8"));
    rows.push(...x.rows);
    lineupRows.push(...x.lineupRows);
  }

const r4 = (n: number) => Math.round(n * 10000) / 10000;
function grade(list: Row[]) {
  const n = list.length;
  const brier = (k: "pInd" | "pLink") => list.reduce((s, x) => s + (x[k] - x.won) ** 2, 0) / n;
  const clamp = (p: number) => Math.min(1 - 1e-3, Math.max(1e-3, p));
  const logLoss = (k: "pInd" | "pLink") => -list.reduce((s, x) => s + x.won * Math.log(clamp(x[k])) + (1 - x.won) * Math.log(1 - clamp(x[k])), 0) / n;
  const d = list.map((x) => (x.pLink - x.won) ** 2 - (x.pInd - x.won) ** 2);
  const mean = d.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(d.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1));
  // Calibration: 10 bins by predicted chance; average |predicted - actual win rate|, weighted by count.
  const ece = (k: "pInd" | "pLink") => {
    const bins = Array.from({ length: 10 }, () => ({ n: 0, p: 0, w: 0 }));
    for (const x of list) {
      const b = bins[Math.min(9, Math.floor(x[k] * 10))];
      b.n++; b.p += x[k]; b.w += x.won;
    }
    return { ece: bins.reduce((s, b) => s + (b.n ? Math.abs(b.p - b.w) : 0), 0) / n, bins: bins.map((b) => (b.n ? { n: b.n, predicted: r4(b.p / b.n), actual: r4(b.w / b.n) } : null)) };
  };
  const ci = ece("pInd"), cl = ece("pLink");
  return {
    matchups: n,
    brierIndependent: r4(brier("pInd")),
    brierLinked: r4(brier("pLink")),
    brierChange: r4(mean),
    brierChangeSe: r4(sd / Math.sqrt(n)),
    logLossIndependent: r4(logLoss("pInd")),
    logLossLinked: r4(logLoss("pLink")),
    calibrationErrorIndependent: r4(ci.ece),
    calibrationErrorLinked: r4(cl.ece),
    avgOddsMove: r4(list.reduce((s, x) => s + Math.abs(x.pLink - x.pInd), 0) / n),
    binsIndependent: ci.bins,
    binsLinked: cl.bins,
  };
}
const out: Record<string, unknown> = { sims, all: grade(rows) };
for (const s of [...new Set(rows.map((x) => x.season))].sort()) out[String(s)] = grade(rows.filter((x) => x.season === s));
out.withStrongLinks = grade(rows.filter((x) => x.links >= 2));
out.fewLinks = grade(rows.filter((x) => x.links < 2));
if (lineupRows.length) {
  const d = lineupRows.filter((x) => x.differs);
  out.lineups = {
    teamWeeks: lineupRows.length,
    differ: d.length,
    winsIndependentLineup: d.reduce((s, x) => s + x.winInd, 0),
    winsLinkedLineup: d.reduce((s, x) => s + x.winLink, 0),
    pointsPerDifferingWeek: d.length ? r4(d.reduce((s, x) => s + x.ptsLink - x.ptsInd, 0) / d.length) : 0,
  };
}
console.log(JSON.stringify(out, null, 2));
