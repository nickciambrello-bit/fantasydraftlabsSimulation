// Does the draft slot finder pick slots that really turn out better? Writes docs/backtests/draft-slots.md.
//
// For each past season (2018-2025 except 2022, whose ADP list is too short), opponent style and keeper setup:
//  1. Rehearse with pre-draft knowledge only: the board is that season's ADP, projections are player outlooks
//     built WITHOUT that season. Run the slot finder (every slot, the same openings as the app) and rank the slots.
//  2. Grade every slot on what really happened: fresh drafts from that slot with the opening the finder chose,
//     rosters scored on the players' real weeks (best lineup each week, weeks 1-14, no waivers).
// Then compare: the finder's pick vs an average slot vs always taking pick 1, and how well the predicted
// slot order matched the real one.
//
// Run: pnpm --filter @fantasy-labs/engine exec vite-node scripts/backtest-draft-slots.ts [runs]
import fs from "node:fs";
import path from "node:path";
import { analogLibrary } from "../src/projections/analogData";
import { buildOutlook, positionRanks, type SkillPosition } from "../src/projections/outlook";
import { scoreLine, SCORING_PRESETS } from "../src/projections/scoring";
import { PLAN_STRATEGIES, runStrategy, type PlanSeasonSim, type PlanSetup, type PlannedKeeper } from "../src/draft/draftPlan";
import { setupAtSlot, simulateDraftSlot } from "../src/draft/draftSlots";
import { replacementLevels, type RoomPlayer } from "../src/draft/draftRoom";
import type { ManagerProfile } from "../src/draft/mockDraftEngine";
import adpData from "../data/historical-adp.json";

const RUNS = Number(process.argv[2] ?? 20);
const TRUTH_RUNS = Number(process.env.TRUTH_RUNS ?? 40);
const TEAMS = 12;
const SLOTS = ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "BN", "BN", "BN", "BN", "BN", "BN"];
const SEASONS = (process.env.SEASONS ?? "2018,2019,2020,2021,2023,2024,2025").split(",").map(Number);
const SCORING = SCORING_PRESETS.half;
const seasonsAdp = (adpData as unknown as { seasons: Record<string, [string, string, number][]> }).seasons;

// JandO-style room: managers who reach for RBs early (see docs/backtests/dossier-many-leagues.md).
const rbHeavy = (key: string): ManagerProfile => ({
  key, name: key, early: { RB: 7, WR: 3, QB: 1, TE: 1 }, mid: { RB: 4, WR: 5, QB: 2, TE: 1 }, late: { RB: 4, WR: 4, QB: 2, TE: 2 }, keeper_rounds: [],
});
const STYLES: Record<string, (t: string) => ManagerProfile | null> = { market: () => null, "rb-heavy (JandO-like)": rbHeavy };

function players(season: number): RoomPlayer[] {
  const list = seasonsAdp[String(season)];
  const base = list.map(([name, position, adp], i) => ({ name, position, adp, rank: i + 1 }));
  const ranks = positionRanks(base);
  return base.map((b) => {
    const o = buildOutlook({ id: b.name, position: b.position as SkillPosition, positionRank: ranks.get(b)! }, analogLibrary, SCORING, { excludeSeason: season });
    return { id: `${b.name}|${b.position}`, name: b.name, position: b.position, sleeper_player_id: null, team: null, rank: b.rank, weekly: o.perWeek, value: 0 };
  });
}

function truthSim(season: number): PlanSeasonSim {
  const weeks = new Map<string, number[]>();
  for (const a of analogLibrary.players) if (a.s === season) weeks.set(`${a.n}|${a.p}`, a.w.map((l) => (l ? scoreLine(l, a.p, SCORING) : NaN)));
  return { weeks: 14, draw: (p) => weeks.get(p.id) ?? new Array(17).fill(0) };
}

/**
 * Keeper-league version: every team keeps one bargain, like JandO (a player drafted late last year who now goes early).
 * Team k keeps the player at ADP spot 3 + 4k (spread over the top ~50) at a cost 4 rounds later than his ADP round.
 * The user's team (T1) keeps one too.
 */
function keepersFor(ps: RoomPlayer[], teams: string[]): PlannedKeeper[] {
  return teams.map((teamId, k) => {
    const player = ps[3 + 4 * k];
    const adpRound = Math.ceil(player.rank / TEAMS);
    return { teamId, round: Math.min(SLOTS.length, adpRound + 4), player };
  });
}

function setupFor(ps: RoomPlayer[], style: (t: string) => ManagerProfile | null, withKeepers: boolean): PlanSetup {
  const teams = Array.from({ length: TEAMS }, (_, i) => `T${i + 1}`);
  const keepers = withKeepers ? keepersFor(ps, teams) : [];
  const kept = new Set(keepers.map((k) => k.player.id));
  const board = ps.filter((p) => !kept.has(p.id)).map((p, i) => ({ ...p, rank: i + 1 }));
  const replacement = replacementLevels(ps, SLOTS, TEAMS);
  for (const p of [...board, ...keepers.map((k) => k.player)]) p.value = Math.max(0, (p.weekly - (replacement[p.position ?? ""] ?? 0)) * 17);
  return {
    players: board, keepers, teams, slotOdds: [], realOrder: teams, pickOwners: {}, profiles: Object.fromEntries(teams.map((t) => [t, t === "T1" ? null : style(t)])),
    slots: SLOTS, rounds: SLOTS.length, replacement, userTeam: "T1", userSlot: null,
  };
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
function spearman(a: number[], b: number[]) {
  const rank = (xs: number[]) => {
    const order = xs.map((v, i) => ({ v, i })).sort((x, y) => x.v - y.v);
    const r = new Array(xs.length);
    order.forEach((o, k) => (r[o.i] = k + 1));
    return r as number[];
  };
  const ra = rank(a), rb = rank(b);
  const ma = mean(ra), mb = mean(rb);
  let num = 0, da = 0, db = 0;
  for (let i = 0; i < a.length; i++) { num += (ra[i] - ma) * (rb[i] - mb); da += (ra[i] - ma) ** 2; db += (rb[i] - mb) ** 2; }
  return num / Math.sqrt(da * db);
}

type Row = { season: number; style: string; keepers: boolean; predicted: number[]; real: number[]; chosen: number; rho: number };
const rows: Row[] = [];
for (const season of SEASONS) {
  const ps = players(season);
  for (const [style, prof] of Object.entries(STYLES)) {
    for (const withKeepers of [false, true]) {
      const seed = `${season}|${style}|${withKeepers}`;
      const setup = setupFor(ps.map((p) => ({ ...p })), prof, withKeepers);
      const slotRuns = setup.teams.map((_, i) => simulateDraftSlot(setup, i + 1, { runs: RUNS, seed: `rehearse|${seed}` }));
      const predicted = slotRuns.map((s) => mean(s.starters));
      // Truth: fresh drafts from each slot with the opening the finder chose there, scored on real weeks.
      const real = slotRuns.map((s) => {
        const strategy = PLAN_STRATEGIES.find((p) => p.id === s.strategy.id)!;
        return mean(runStrategy({ ...setupAtSlot(setup, s.slot), season: truthSim(season) }, strategy, TRUTH_RUNS, `truth|${seed}`).map((r) => r.score));
      });
      const chosen = predicted.indexOf(Math.max(...predicted)) + 1;
      const rho = spearman(predicted, real);
      rows.push({ season, style, keepers: withKeepers, predicted, real, chosen, rho });
      console.error(season, style, withKeepers ? "keepers" : "no keepers", "chose", chosen, "rho", rho.toFixed(2), "real best", real.indexOf(Math.max(...real)) + 1);
    }
  }
}

// Points per SEASON (14 weeks), season-clustered 95% CI.
function effect(f: (r: Row) => number, filter: (r: Row) => boolean = () => true) {
  const sel = rows.filter(filter);
  const bySeason = SEASONS.map((s) => mean(sel.filter((r) => r.season === s).map(f)));
  const m = mean(bySeason);
  const sd = Math.sqrt(bySeason.reduce((x, v) => x + (v - m) ** 2, 0) / (bySeason.length - 1));
  const t = 2.45; // 6 degrees of freedom
  const se = sd / Math.sqrt(bySeason.length);
  return { m, lo: m - t * se, hi: m + t * se, by: bySeason.map((v) => (v >= 0 ? "+" : "") + v.toFixed(Math.abs(v) < 10 ? 1 : 0)).join(" / ") };
}
const line = (label: string, f: (r: Row) => number, filter?: (r: Row) => boolean, digits = 1) => {
  const e = effect(f, filter);
  return `| ${label} | ${e.m >= 0 ? "+" : ""}${e.m.toFixed(digits)} | ${e.lo.toFixed(digits)} to ${e.hi.toFixed(digits)} | ${e.by} |`;
};
const vsAvg = (r: Row) => (r.real[r.chosen - 1] - mean(r.real)) * 14;
const vsPick1 = (r: Row) => (r.real[r.chosen - 1] - r.real[0]) * 14;
const spread = (r: Row) => (Math.max(...r.real) - Math.min(...r.real)) * 14;
const predSpread = (r: Row) => (Math.max(...r.predicted) - Math.min(...r.predicted)) * 14;
const regret = (r: Row) => (r.real[r.chosen - 1] - Math.max(...r.real)) * 14;
const header = "| Measure | Average | Season 95% CI | " + SEASONS.join(" / ") + " |\n|---|---|---|---|";

const avgBy = (pick: (r: Row) => number[]) => Array.from({ length: TEAMS }, (_, i) => mean(rows.map((r) => pick(r)[i]) )).map((v) => v);
const predAvg = avgBy((r) => r.predicted.map((v) => (v - mean(r.predicted)) * 14));
const realAvg = avgBy((r) => r.real.map((v) => (v - mean(r.real)) * 14));
const chosenCount = Array.from({ length: TEAMS }, (_, i) => rows.filter((r) => r.chosen === i + 1).length);

const doc = `# Draft slot finder backtest

Generated by \`packages/engine/scripts/backtest-draft-slots.ts\` (${RUNS} rehearsal drafts per opening per slot, ${TRUTH_RUNS} graded drafts per slot). ${TEAMS}-team half-PPR, ${SLOTS.filter((s) => s !== "BN").join("/")} + ${SLOTS.filter((s) => s === "BN").length} bench, snake; seasons ${SEASONS.join(", ")}; two opponent styles (market and RB-heavy, JandO-like) and two keeper setups (none, and one bargain keeper per team, in the round it costs).

Each season the finder only knows that season's ADP and player outlooks built from OTHER seasons. It ranks all ${TEAMS} slots. Every slot is then graded on fresh drafts with the opening the finder chose there, scored with the players' real weekly points (best lineup, weeks 1-14, no waivers).

## Does the finder's slot really do better? (points per season)

${header}
${line("Finder's slot vs the average slot", vsAvg)}
${line("... no keepers", vsAvg, (r) => !r.keepers)}
${line("... with keepers", vsAvg, (r) => r.keepers)}
${line("Finder's slot vs always taking pick 1", vsPick1)}
${line("Finder's slot vs the slot that really was best (hindsight)", regret)}
${line("Real gap, best slot to worst slot", spread)}
${line("Predicted gap, best slot to worst slot", predSpread)}

## Did the predicted slot order match the real one?

Rank correlation between the predicted and real value of the ${TEAMS} slots (1 = same order, 0 = no relation).

${header}
${line("All rooms", (r) => r.rho, undefined, 2)}
${line("No keepers", (r) => r.rho, (r) => !r.keepers, 2)}
${line("With keepers", (r) => r.rho, (r) => r.keepers, 2)}

## Average value of each slot (points per season vs the average slot)

| Slot | ${Array.from({ length: TEAMS }, (_, i) => i + 1).join(" | ")} |
|---|${"---|".repeat(TEAMS)}
| Predicted | ${predAvg.map((v) => (v >= 0 ? "+" : "") + v.toFixed(0)).join(" | ")} |
| Real | ${realAvg.map((v) => (v >= 0 ? "+" : "") + v.toFixed(0)).join(" | ")} |
| Times the finder chose it | ${chosenCount.join(" | ")} |

## Every room

| Season | Room | Keepers | Finder chose | Real best | Rank corr. |
|---|---|---|---|---|---|
${rows.map((r) => `| ${r.season} | ${r.style} | ${r.keepers ? "yes" : "no"} | ${r.chosen} | ${r.real.indexOf(Math.max(...r.real)) + 1} | ${r.rho.toFixed(2)} |`).join("\n")}
`;
const out = path.resolve(__dirname, "../../../docs/backtests/draft-slots.md");
fs.writeFileSync(out, doc);
fs.writeFileSync(path.resolve(__dirname, "../../../research/draft-plan/slot-rows.json"), JSON.stringify(rows));
console.log(doc);
