// Builds data/weekly-ratios.json: how a player's score in one game compares
// with what he was expected to score, by position, from every game played in
// the analog library (2018-2025).
//
// The expectation for a game is the player's average over his OTHER games
// that season (leave-one-out), so a big game doesn't raise its own baseline.
// Each position gets 101 quantiles of score / expectation, which the matchup
// simulator multiplies by a projection to draw a realistic week.
//
// Run: pnpm --filter @fantasy-labs/engine build:weekly
import fs from "node:fs";
import path from "node:path";
import { analogLibrary } from "../src/projections/analogData";
import { SKILL_POSITIONS } from "../src/projections/outlook";
import { scoreLine, SCORING_PRESETS } from "../src/projections/scoring";

const MIN_EXPECTED = 5; // skip games where the baseline is too small to divide by
const MIN_GAMES = 4;

const out: Record<string, number[]> = {};
const counts: Record<string, number> = {};
for (const position of SKILL_POSITIONS) {
  const ratios: number[] = [];
  for (const season of analogLibrary.players) {
    if (season.p !== position) continue;
    const games = season.w
      .filter((l): l is NonNullable<typeof l> => l !== null)
      .map((l) => scoreLine(l, position, SCORING_PRESETS.half));
    if (games.length < MIN_GAMES) continue;
    const total = games.reduce((a, b) => a + b, 0);
    for (const g of games) {
      const expected = (total - g) / (games.length - 1);
      if (expected < MIN_EXPECTED) continue;
      ratios.push(g / expected);
    }
  }
  ratios.sort((a, b) => a - b);
  counts[position] = ratios.length;
  out[position] = Array.from({ length: 101 }, (_, i) => {
    const idx = Math.min(ratios.length - 1, Math.round((i / 100) * (ratios.length - 1)));
    return Math.round(ratios[idx] * 1000) / 1000;
  });
}

const doc = {
  version: 1,
  description:
    "Per-position quantiles (0%..100%) of game score divided by the player's leave-one-out season average, half-PPR, 2018-2025 drafted players. Multiply by a projection to draw a game.",
  games: counts,
  quantiles: out,
};
fs.writeFileSync(path.resolve(__dirname, "../data/weekly-ratios.json"), JSON.stringify(doc, null, 1));
console.log(counts, Object.fromEntries(Object.entries(out).map(([k, q]) => [k, [q[10], q[25], q[50], q[75], q[90]]])));
