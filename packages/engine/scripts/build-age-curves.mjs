// Builds data/age-curves.json: how a fantasy-relevant player's next season
// compares with this one, by position and age, measured on real NFL seasons
// (nflverse, 2018 on). Also writes a leave-one-season-out backtest to
// docs/backtests/keeper-age-curves.md.
//
// Usage: node scripts/build-age-curves.mjs [csvDir]
// Needs stats_player_week_<season>.csv and players.csv (birth dates) from the
// nflverse-data GitHub releases; missing files are downloaded.
//
// Method, in plain terms:
// 1. Every QB/RB/WR/TE season since 2018 with 6+ games that ranked as a
//    fantasy starter by points per game (top 24 QB, 48 RB, 60 WR, 24 TE),
//    half-PPR, weeks 1-17.
// 2. "Kept" = next season's total points divided by this season's points per
//    game x 17 x 0.85 (the keeper tool's own value formula). A player who
//    retires or misses the year counts as 0, so injury and decline risk are in.
// 3. For each position and age, a smooth average of that ratio (Gaussian
//    kernel, 2 years wide), divided by the position's overall average. 1.00 =
//    a typical player at that position; 0.84 = expect 16% less than typical.
//    The middle-half range (25th to 75th percentile) comes from the same kernel.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(here, "..", "data");
const docsFile = path.join(here, "..", "..", "..", "docs", "backtests", "keeper-age-curves.md");
const csvDir = process.argv[2] ?? path.join(dataDir, ".cache");
const FIRST = 2018;
const LAST_PAIR = 2025; // last season whose next season (2026) has data
const POSITIONS = ["QB", "RB", "WR", "TE"];
const STARTERS = { QB: 24, RB: 48, WR: 60, TE: 24 };
const AGES = Array.from({ length: 20 }, (_, i) => 21 + i); // 21..40
const BANDWIDTH = 2;
// QB and TE curves made next-season predictions slightly worse in the
// backtest (see the report), so the app only adjusts RBs and WRs for age.
const APPLIED = new Set(["RB", "WR"]);

fs.mkdirSync(csvDir, { recursive: true });

function splitCsvLine(line) {
  const cells = [];
  let cur = "";
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; }
      else if (c === '"') quoted = false;
      else cur += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") { cells.push(cur); cur = ""; }
    else cur += c;
  }
  cells.push(cur);
  return cells;
}

async function loadCsv(file, url) {
  const full = path.join(csvDir, file);
  if (!fs.existsSync(full) || fs.statSync(full).size < 100_000) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Download failed ${res.status}: ${url}`);
    fs.writeFileSync(full, Buffer.from(await res.arrayBuffer()));
  }
  const lines = fs.readFileSync(full, "utf8").split(/\r?\n/).filter(Boolean);
  const header = splitCsvLine(lines[0]);
  return lines.slice(1).map((line) => {
    const cells = splitCsvLine(line);
    const row = {};
    header.forEach((h, i) => (row[h] = cells[i]));
    return row;
  });
}

const num = (v) => (v === undefined || v === "" || v === "NA" ? 0 : Number(v));

async function main() {
  const players = await loadCsv("players.csv", "https://github.com/nflverse/nflverse-data/releases/download/players/players.csv");
  const born = new Map(players.filter((p) => p.birth_date && p.birth_date !== "NA").map((p) => [p.gsis_id, new Date(p.birth_date)]));

  // player-season totals
  const seasons = new Map(); // `${id}|${season}` -> {pos, games, pts}
  for (let s = FIRST; s <= LAST_PAIR + 1; s++) {
    const rows = await loadCsv(
      `stats_player_week_${s}.csv`,
      `https://github.com/nflverse/nflverse-data/releases/download/stats_player/stats_player_week_${s}.csv`
    );
    for (const r of rows) {
      if (r.season_type !== "REG" || num(r.week) > 17 || !POSITIONS.includes(r.position)) continue;
      const key = `${r.player_id}|${s}`;
      const e = seasons.get(key) ?? { id: r.player_id, name: r.player_display_name, season: s, pos: r.position, games: 0, pts: 0 };
      e.games += 1;
      e.pts += num(r.fantasy_points) + 0.5 * num(r.receptions);
      seasons.set(key, e);
    }
  }

  // fantasy starters by points per game, then pair with next season
  const pairs = [];
  for (let s = FIRST; s <= LAST_PAIR; s++) {
    for (const pos of POSITIONS) {
      const list = [...seasons.values()]
        .filter((e) => e.season === s && e.pos === pos && e.games >= 6)
        .sort((a, b) => b.pts / b.games - a.pts / a.games)
        .slice(0, STARTERS[pos]);
      for (const e of list) {
        const birth = born.get(e.id);
        if (!birth) continue;
        const age = (new Date(`${s}-09-01`) - birth) / (365.25 * 864e5);
        const next = seasons.get(`${e.id}|${s + 1}`);
        const base = (e.pts / e.games) * 17 * 0.85;
        pairs.push({ name: e.name, season: s, pos, age, base, nextPts: next?.pts ?? 0, ratio: (next?.pts ?? 0) / base });
      }
    }
  }

  const curves = {};
  for (const pos of POSITIONS) curves[pos] = buildCurve(pairs.filter((p) => p.pos === pos));

  // Leave-one-season-out backtest: curves built without season s predict s -> s+1.
  const rows = [];
  for (let s = FIRST; s <= LAST_PAIR; s++) {
    for (const pos of POSITIONS) {
      const train = pairs.filter((p) => p.pos === pos && p.season !== s);
      const curve = buildCurve(train);
      for (const p of pairs.filter((q) => q.pos === pos && q.season === s)) {
        const before = p.base * curve.mean;
        const after = APPLIED.has(pos) ? before * at(curve, p.age, "factor") : before;
        const allAges = before * at(curve, p.age, "factor");
        rows.push({ ...p, before, after, allAges });
      }
    }
  }

  const out = {
    version: 1,
    builtAt: new Date().toISOString().slice(0, 10),
    source: "nflverse stats_player_week + players.csv birth dates, half-PPR, weeks 1-17",
    method: "next-season points / (this-season points per game x 17 x 0.85), fantasy starters by PPG, Gaussian kernel 2 years wide, relative to the position average",
    seasons: `${FIRST}-${LAST_PAIR} -> next season`,
    ages: AGES,
    positions: Object.fromEntries(
      POSITIONS.map((pos) => [
        pos,
        {
          samples: curves[pos].samples,
          applied: APPLIED.has(pos),
          factor: curves[pos].factor.map(r2),
          low: curves[pos].low.map(r2),
          high: curves[pos].high.map(r2),
        },
      ])
    ),
  };
  fs.writeFileSync(path.join(dataDir, "age-curves.json"), JSON.stringify(out) + "\n");
  fs.writeFileSync(docsFile, report(out, rows));
  console.log(`age-curves.json: ${pairs.length} player-season pairs`);
  console.log(fs.readFileSync(docsFile, "utf8"));
}

function buildCurve(pairs) {
  const mean = avg(pairs.map((p) => p.ratio));
  const factor = [], low = [], high = [];
  let last = null;
  for (const age of AGES) {
    const w = pairs.map((p) => Math.exp(-0.5 * ((p.age - age) / BANDWIDTH) ** 2));
    const total = w.reduce((a, b) => a + b, 0);
    if (total < 3 && last) {
      // Too few players this old: hold the last measured value.
      factor.push(last.f); low.push(last.l); high.push(last.h);
      continue;
    }
    const f = pairs.reduce((s, p, i) => s + p.ratio * w[i], 0) / total / mean;
    const l = weightedQuantile(pairs.map((p) => p.ratio / mean), w, 0.25);
    const h = weightedQuantile(pairs.map((p) => p.ratio / mean), w, 0.75);
    last = { f, l, h };
    factor.push(f); low.push(l); high.push(h);
  }
  return { mean, factor, low, high, samples: pairs.length };
}

function at(curve, age, key) {
  const a = Math.max(AGES[0], Math.min(AGES[AGES.length - 1], age));
  const i = Math.min(AGES.length - 2, Math.floor(a - AGES[0]));
  const t = a - AGES[i];
  return curve[key][i] * (1 - t) + curve[key][i + 1] * t;
}

function weightedQuantile(values, weights, q) {
  const order = values.map((_, i) => i).sort((a, b) => values[a] - values[b]);
  const total = weights.reduce((a, b) => a + b, 0);
  let c = 0;
  for (const i of order) {
    c += weights[i] / total;
    if (c >= q) return values[i];
  }
  return values[order[order.length - 1]];
}

function rank(values) {
  const order = values.map((_, i) => i).sort((a, b) => values[a] - values[b]);
  const r = new Array(values.length);
  order.forEach((i, k) => (r[i] = k));
  return r;
}

function spearman(a, b) {
  const ra = rank(a), rb = rank(b);
  const ma = avg(ra), mb = avg(rb);
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < ra.length; i++) {
    num += (ra[i] - ma) * (rb[i] - mb);
    da += (ra[i] - ma) ** 2;
    db += (rb[i] - mb) ** 2;
  }
  return num / Math.sqrt(da * db);
}

const avg = (xs) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const r2 = (x) => Math.round(x * 100) / 100;
const mae = (rows, key) => avg(rows.map((r) => Math.abs(r[key] - r.nextPts)));

function report(out, rows) {
  const groups = [
    ["All starters", rows],
    ...POSITIONS.map((pos) => [pos, rows.filter((r) => r.pos === pos)]),
    ["RB and WR aged 28+", rows.filter((r) => (r.pos === "RB" || r.pos === "WR") && r.age >= 28)],
    ["RB and WR aged 25 and under", rows.filter((r) => (r.pos === "RB" || r.pos === "WR") && r.age < 26)],
  ];
  const table = groups
    .map(([label, g]) => {
      const b = mae(g, "before"), a = mae(g, "after");
      const sb = spearman(g.map((r) => r.before), g.map((r) => r.nextPts));
      const sa = spearman(g.map((r) => r.after), g.map((r) => r.nextPts));
      return `| ${label} | ${g.length} | ${b.toFixed(1)} | ${a.toFixed(1)} | ${((1 - a / b) * 100).toFixed(1)}% | ${sb.toFixed(3)} | ${sa.toFixed(3)} |`;
    })
    .join("\n");
  const curveRows = [22, 24, 26, 28, 30, 32, 34]
    .map((age) => `| ${age} | ${POSITIONS.map((p) => out.positions[p].factor[age - 21].toFixed(2)).join(" | ")} |`)
    .join("\n");
  return `# Keeper age curves: backtest

Built ${out.builtAt} by \`packages/engine/scripts/build-age-curves.mjs\` from ${out.source}.

**Question:** a keeper's value is next season's points. Does adjusting this season's production for the player's age predict next season better than ignoring age?

**Test:** every fantasy-starter season from ${out.seasons} (${rows.length} player-seasons). For each season, the age curves are rebuilt *without* that season, then used to predict it (leave one season out). "Before" = this season's points per game x 17 x 0.85, times the position's average carry-over. "After" = the same, times the age factor. Players who retire or miss the next year count as 0 points.

| Group | Players | Error before (pts) | Error after (pts) | Better by | Rank agreement before | Rank agreement after |
|---|---|---|---|---|---|---|
${table}

"After" is what the app uses: RB and WR adjusted for age, QB and TE left as they were. Adjusting QBs and TEs too was tested and made them slightly worse (QB error ${mae(rows.filter((r) => r.pos === "QB"), "allAges").toFixed(1)} vs ${mae(rows.filter((r) => r.pos === "QB"), "before").toFixed(1)}, TE ${mae(rows.filter((r) => r.pos === "TE"), "allAges").toFixed(1)} vs ${mae(rows.filter((r) => r.pos === "TE"), "before").toFixed(1)}), so their curves are shown below for reference only.

Error = average miss on next season's total half-PPR points. Rank agreement = Spearman correlation between the predicted and actual order (1.0 = perfect order).

## The curves (1.00 = a typical starter at that position)

| Age this season | QB | RB | WR | TE |
|---|---|---|---|---|
${curveRows}

Read: a 30-year-old RB is expected to keep about ${Math.round(out.positions.RB.factor[9] * 100)}% of what a typical starting RB keeps from one year to the next; a 24-year-old about ${Math.round(out.positions.RB.factor[3] * 100)}%.

## Limits

- The keeper tool's input is this season's *projected* production (Sleeper), not actual points, so live accuracy will differ a little from this test.
- Small samples past 33 (RB), 34 (WR) and 37 (QB/TE): the curve holds its last measured value there.
- Team changes, contracts and rookies aren't in this yet; they come with our own season projections (Phase 3).
`;
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
