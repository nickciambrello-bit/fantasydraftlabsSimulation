// Builds data/analogs.json: every drafted QB/RB/WR/TE player-season from
// 2018 on, with its preseason ADP and what it actually scored each week.
// The projection model draws from these real seasons instead of a formula.
//
// Usage: node scripts/build-analogs.mjs [csvDir]
// Weekly stats come from nflverse (stats_player_week_<season>.csv). Files
// missing from csvDir are downloaded from the nflverse-data GitHub release.

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dataDir = path.join(here, "..", "data");
const csvDir = process.argv[2] ?? path.join(dataDir, ".cache");
const WEEKS = 17; // fantasy regular season + playoffs, weeks 1-17

fs.mkdirSync(csvDir, { recursive: true });

export function normalizeName(name) {
  return name
    .toLowerCase()
    .replace(/[.'’`]/g, "")
    .replace(/\b(jr|sr|ii|iii|iv|v)\b/g, "")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

// Names that differ between the ADP source and nflverse beyond punctuation.
const ALIASES = {
  "mitch trubisky": "mitchell trubisky",
  "joshua palmer": "josh palmer",
  "hollywood brown": "marquise brown",
  "robbie anderson": "robbie chosen",
  "jeff wilson": "jeffery wilson",
  "eli mitchell": "elijah mitchell",
  "will fuller v": "will fuller",
  "william fuller": "will fuller",
  "de von achane": "devon achane",
  "nathaniel dell": "tank dell",
};

// Quote-aware split: headshot URLs and kicking lists contain commas.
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

function parseCsv(text) {
  const lines = text.split(/\r?\n/).filter(Boolean);
  const header = lines[0].split(",");
  return lines.slice(1).map((line) => {
    const cells = splitCsvLine(line);
    const row = {};
    header.forEach((h, i) => (row[h] = cells[i]));
    return row;
  });
}

async function loadSeason(season) {
  const file = path.join(csvDir, `stats_player_week_${season}.csv`);
  if (!fs.existsSync(file)) {
    const url = `https://github.com/nflverse/nflverse-data/releases/download/stats_player/stats_player_week_${season}.csv`;
    const res = await fetch(url);
    if (!res.ok) throw new Error(`Download failed ${res.status}: ${url}`);
    fs.writeFileSync(file, Buffer.from(await res.arrayBuffer()));
  }
  return parseCsv(fs.readFileSync(file, "utf8"));
}

const num = (v) => (v === undefined || v === "" || v === "NA" ? 0 : Number(v));
const r1 = (v) => Math.round(v * 10) / 10;

async function main() {
  const adp = JSON.parse(fs.readFileSync(path.join(dataDir, "historical-adp.json"), "utf8"));
  const out = [];
  const unmatched = [];

  for (const [seasonStr, players] of Object.entries(adp.seasons)) {
    const season = Number(seasonStr);
    const rows = (await loadSeason(season)).filter(
      (r) => r.season_type === "REG" && Number(r.week) <= WEEKS
    );
    // name -> position -> week -> stat line
    const byName = new Map();
    for (const r of rows) {
      const n = normalizeName(r.player_display_name);
      if (!byName.has(n)) byName.set(n, new Map());
      const byPos = byName.get(n);
      if (!byPos.has(r.position)) byPos.set(r.position, new Map());
      byPos.get(r.position).set(Number(r.week), r);
    }

    const sorted = [...players].sort((a, b) => a[2] - b[2]);
    const posCount = {};
    for (const [name, position, adpValue] of sorted) {
      posCount[position] = (posCount[position] ?? 0) + 1;
      const n = normalizeName(name);
      if (n === "deleted deleted") continue;
      const byPos = byName.get(ALIASES[n] ?? n);
      // Same position first; otherwise accept a unique listing under another
      // position (nflverse lists Ty Montgomery as WR, N'Keal Harry as TE).
      let weeks = byPos?.get(position);
      if (!weeks && byPos?.size === 1) weeks = [...byPos.values()][0];
      if (!weeks) {
        // Drafted but no regular-season stats: a real outcome (holdout,
        // season-ending injury, never active). Kept as a zero-game season.
        unmatched.push(`${season} ${name} ${position} ADP ${adpValue}`);
      }
      const w = [];
      for (let week = 1; week <= WEEKS; week++) {
        const r = weeks?.get(week);
        // Absent = bye, injury, inactive or benched: no fantasy points that week.
        w.push(r ? [r1(num(r.fantasy_points)), num(r.receptions), num(r.passing_tds)] : null);
      }
      out.push({ s: season, n: name, p: position, adp: adpValue, pr: posCount[position], w });
    }
  }

  const doc = {
    version: 1,
    builtAt: new Date().toISOString().slice(0, 10),
    weeks: WEEKS,
    sources: {
      adp: adp.source,
      stats: "nflverse stats_player_week (fantasy_points = standard scoring: 4-pt pass TD, 0 PPR)",
    },
    // w[i] = [standard points, receptions, passing TDs] for week i+1, or null if he didn't play
    players: out,
  };
  fs.writeFileSync(path.join(dataDir, "analogs.json"), JSON.stringify(doc));
  console.log(`player-seasons: ${out.length}, with no stats (kept as zero-game seasons): ${unmatched.length}`);
  if (unmatched.length) console.log(unmatched.join("\n"));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
