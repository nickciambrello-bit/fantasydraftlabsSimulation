// Writes docs/backtests/player-outlooks.md. Run: pnpm --filter @fantasy-labs/engine backtest
import fs from "node:fs";
import path from "node:path";
import { analogLibrary } from "../src/projections/analogData";
import { backtestOutlooks } from "../src/projections/backtest";
import { SCORING_PRESETS } from "../src/projections/scoring";

const { rows, seasons } = backtestOutlooks(analogLibrary, SCORING_PRESETS.half);
const table = [
  "| Position | Player-seasons | In 10th-90th range (target 80%) | In 25th-75th range (target 50%) | Avg miss: analogs | Avg miss: v1.7.1 formula | Avg miss: repo formula | Bias: analogs | Bias: v1.7.1 | Bias: repo |",
  "|---|---|---|---|---|---|---|---|---|---|",
  ...rows.map((r) =>
    `| ${r.position} | ${r.n} | ${r.coverage80}% | ${r.coverage50}% | ${r.maeAnalogs} | ${r.maeV171} | ${r.maeRepo} | ${r.biasAnalogs > 0 ? "+" : ""}${r.biasAnalogs} | ${r.biasV171 > 0 ? "+" : ""}${r.biasV171} | ${r.biasRepo > 0 ? "+" : ""}${r.biasRepo} |`
  ),
].join("\n");

const doc = `# Player outlook backtest

Half-PPR season totals (weeks 1-17), seasons ${seasons[0]}-${seasons[seasons.length - 1]}, leave-one-season-out: each season is predicted using only the other seasons.
Players: drafted QB1-24, RB1-50, WR1-60, TE1-24 by preseason ADP. "Avg miss" is the mean absolute difference between the expected and actual season total, in fantasy points. "Bias" is predicted minus actual on average (positive = too optimistic).

${table}

- **Analogs**: this engine. Real player-seasons drafted at a similar position rank, weighted by closeness.
- **v1.7.1 formula**: Fantasy Draft Labs v1.7.1 fallback when no projections are uploaded, \`max(4, base - position rank x decay)\` x 17.
- **Repo formula**: Strategy Lab's \`estimatePPG\` in this repo, a straight line on overall rank, x 17.

Regenerate with \`pnpm --filter @fantasy-labs/engine backtest\`.
`;
const out = path.resolve(__dirname, "../../../docs/backtests/player-outlooks.md");
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, doc);
console.log(table);
