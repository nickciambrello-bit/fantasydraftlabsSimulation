// Does the upgraded draft rehearsal pick better strategies? Writes docs/backtests/draft-rehearsal.md.
//
// For each past season (2018-2025 except 2022, whose ADP list is too short), draft slot and opponent style:
//  1. Rehearse with only pre-draft knowledge: the board is that season's ADP, projections come from
//     player outlooks built WITHOUT that season. Pick the best strategy three ways:
//       - "projection" (today's Draft Plan: score rosters on their projections),
//       - "simulated seasons" (score rosters on drawn seasons, the upgrade),
//       - "simulated seasons + price fixes" (also mark down injury-returners x0.82 and late rookies x0.95).
//  2. Grade every strategy on what really happened: fresh drafts, rosters scored on the players' real weeks.
//
// Run: pnpm --filter @fantasy-labs/engine exec vite-node scripts/backtest-draft-plan.ts [runs]
import fs from "node:fs";
import path from "node:path";
import { analogLibrary } from "../src/projections/analogData";
import { buildOutlook, positionRanks, type SkillPosition } from "../src/projections/outlook";
import { scoreLine, SCORING_PRESETS } from "../src/projections/scoring";
import { analogSeasonSim, PLAN_STRATEGIES, runStrategy, type PlanSeasonSim, type PlanSetup } from "../src/draft/draftPlan";
import { replacementLevels, type RoomPlayer } from "../src/draft/draftRoom";
import type { ManagerProfile } from "../src/draft/mockDraftEngine";
import adpData from "../data/historical-adp.json";

const RUNS = Number(process.argv[2] ?? 30);
const TRUTH_RUNS = Math.round(RUNS * 1.5);
const TEAMS = 10;
const SLOTS = ["QB", "RB", "RB", "WR", "WR", "TE", "FLEX", "BN", "BN", "BN", "BN", "BN", "BN"];
const SEASONS = (process.env.SEASONS ?? "2018,2019,2020,2021,2023,2024,2025").split(",").map(Number);
const USER_SLOTS = (process.env.USER_SLOTS ?? "1,4,7,10").split(",").map(Number);
const SCORING = SCORING_PRESETS.half;
const FIX = { missed: Number(process.env.FIX_MISSED ?? 0.82), lateRookie: Number(process.env.FIX_ROOKIE ?? 0.95), lateAdp: 84 };
const flags: Record<string, Record<string, { missed: number; rookie: number }>> = JSON.parse(
  fs.readFileSync(path.resolve(__dirname, "../../../research/draft-plan/flags.json"), "utf8")
);
const seasonsAdp = (adpData as unknown as { seasons: Record<string, [string, string, number][]> }).seasons;

// JandO-style room: managers who reach for RBs early (see docs/backtests/dossier-many-leagues.md).
const rbHeavy = (key: string): ManagerProfile => ({
  key, name: key, early: { RB: 7, WR: 3, QB: 1, TE: 1 }, mid: { RB: 4, WR: 5, QB: 2, TE: 1 }, late: { RB: 4, WR: 4, QB: 2, TE: 2 }, keeper_rounds: [],
});
const STYLES: Record<string, (t: string) => ManagerProfile | null> = { market: () => null, "rb-heavy (JandO-like)": rbHeavy };

function players(season: number, fix: boolean): RoomPlayer[] {
  const list = seasonsAdp[String(season)];
  const base = list.map(([name, position, adp], i) => ({ name, position, adp, rank: i + 1 }));
  const ranks = positionRanks(base);
  return base.map((b) => {
    const o = buildOutlook({ id: b.name, position: b.position as SkillPosition, positionRank: ranks.get(b)! }, analogLibrary, SCORING, { excludeSeason: season });
    let weekly = o.perWeek; // points per week counting expected missed games: the honest pre-draft number
    const f = flags[String(season)]?.[`${b.name}|${b.position}`];
    if (fix && f?.missed) weekly *= FIX.missed;
    if (fix && f?.rookie && b.adp > FIX.lateAdp) weekly *= FIX.lateRookie;
    return { id: `${b.name}|${b.position}`, name: b.name, position: b.position, sleeper_player_id: null, team: null, rank: b.rank, weekly, value: 0 };
  });
}

function truthSim(season: number): PlanSeasonSim {
  const weeks = new Map<string, number[]>();
  for (const a of analogLibrary.players) if (a.s === season) weeks.set(`${a.n}|${a.p}`, a.w.map((l) => (l ? scoreLine(l, a.p, SCORING) : NaN)));
  return { weeks: 14, draw: (p) => weeks.get(p.id) ?? new Array(17).fill(0) };
}

function setupFor(ps: RoomPlayer[], style: (t: string) => ManagerProfile | null, userSlot: number): PlanSetup {
  const teams = Array.from({ length: TEAMS }, (_, i) => `T${i + 1}`);
  const order = teams.filter((t) => t !== "T1");
  order.splice(userSlot - 1, 0, "T1");
  const replacement = replacementLevels(ps, SLOTS, TEAMS);
  for (const p of ps) p.value = Math.max(0, (p.weekly - (replacement[p.position ?? ""] ?? 0)) * 17);
  return {
    players: ps, keepers: [], teams, slotOdds: [], realOrder: order, pickOwners: {}, profiles: Object.fromEntries(teams.map((t) => [t, t === "T1" ? null : style(t)])),
    slots: SLOTS, rounds: SLOTS.length, replacement, userTeam: "T1", userSlot: null,
  };
}

const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / Math.max(1, xs.length);
const chooseBest = (setup: PlanSetup, seed: string) =>
  PLAN_STRATEGIES.map((s) => ({ id: s.id, score: mean(runStrategy(setup, s, RUNS, seed).map((r) => r.score)) })).sort((a, b) => b.score - a.score)[0].id;

type Row = { season: number; style: string; slot: number; truth: Record<string, number>; pick: Record<string, string> };
const rows: Row[] = [];
for (const season of SEASONS) {
  const plain = players(season, false);
  const fixed = players(season, true);
  for (const [style, prof] of Object.entries(STYLES)) {
    for (const slot of USER_SLOTS) {
      const seed = `${season}|${style}|${slot}`;
      const sPlain = setupFor(plain.map((p) => ({ ...p })), prof, slot);
      const sFixed = setupFor(fixed.map((p) => ({ ...p })), prof, slot);
      const pick = {
        projection: chooseBest(sPlain, `rehearse|${seed}`),
        simulated: chooseBest({ ...sPlain, season: analogSeasonSim(sPlain.players, analogLibrary, SCORING, { excludeSeason: season }) }, `rehearse|${seed}`),
        "simulated+fixes": chooseBest({ ...sFixed, season: analogSeasonSim(sFixed.players, analogLibrary, SCORING, { excludeSeason: season }) }, `rehearse|${seed}`),
      };
      // Truth: fresh drafts, real weeks. Price fixes change how WE value players while drafting, so each choice is graded with its own board.
      const truth: Record<string, number> = {};
      const grade = (setup: PlanSetup, id: string) =>
        mean(runStrategy({ ...setup, season: truthSim(season) }, PLAN_STRATEGIES.find((s) => s.id === id)!, TRUTH_RUNS, `truth|${seed}`).map((r) => r.score));
      for (const s of PLAN_STRATEGIES) truth[s.id] = grade(sPlain, s.id);
      truth["projection"] = truth[pick.projection];
      truth["simulated"] = truth[pick.simulated];
      truth["simulated+fixes"] = grade(sFixed, pick["simulated+fixes"]);
      truth["best-fit+fixes"] = grade(sFixed, "best-fit");
      rows.push({ season, style, slot, truth, pick });
      console.error(season, style, slot, pick, Object.fromEntries(Object.entries(truth).map(([k, v]) => [k, v.toFixed(2)])).projection, truth.simulated.toFixed(2), truth["simulated+fixes"].toFixed(2));
    }
  }
}

// Report: points per SEASON (14 weeks) vs today's plan ("projection" choice), season-clustered CI.
function effect(a: string, b: string, filter: (r: Row) => boolean = () => true) {
  const sel = rows.filter(filter);
  const bySeason = SEASONS.map((s) => mean(sel.filter((r) => r.season === s).map((r) => (r.truth[a] - r.truth[b]) * 14)));
  const m = mean(bySeason);
  const sd = Math.sqrt(bySeason.reduce((x, v) => x + (v - m) ** 2, 0) / (bySeason.length - 1));
  const t = 2.45; // 6 degrees of freedom
  const se = sd / Math.sqrt(bySeason.length);
  return { m, lo: m - t * se, hi: m + t * se, by: bySeason.map((v) => (v >= 0 ? "+" : "") + v.toFixed(0)).join(" / ") };
}
const line = (label: string, a: string, b: string, f?: (r: Row) => boolean) => {
  const e = effect(a, b, f);
  return `| ${label} | ${e.m >= 0 ? "+" : ""}${e.m.toFixed(1)} | ${e.lo.toFixed(0)} to ${e.hi.toFixed(0)} | ${e.by} |`;
};
const picks = (k: string) => {
  const c: Record<string, number> = {};
  for (const r of rows) c[r.pick[k]] = (c[r.pick[k]] ?? 0) + 1;
  return Object.entries(c).sort((a, b) => b[1] - a[1]).map(([id, n]) => `${id} ${n}`).join(", ");
};
const header = "| Comparison | Pts per season | Season 95% CI | " + SEASONS.join(" / ") + " |\n|---|---|---|---|";
const doc = `# Draft rehearsal backtest

Generated by \`packages/engine/scripts/backtest-draft-plan.ts\` (${RUNS} rehearsal drafts per strategy, ${TRUTH_RUNS} graded drafts). ${TEAMS}-team half-PPR, ${SLOTS.filter((s) => s !== "BN").join("/")} + ${SLOTS.filter((s) => s === "BN").length} bench; slots ${USER_SLOTS.join(", ")}; two opponent styles; seasons ${SEASONS.join(", ")}.

Each season the rehearsal only knows that season's ADP and player outlooks built from OTHER seasons. Every strategy it might choose is then graded on fresh drafts scored with the players' real weekly points (best lineup, weeks 1-14, no waivers).

## Upgrade vs today's Draft Plan (points per season)

${header}
${line("Simulated seasons vs projection scoring (all rooms)", "simulated", "projection")}
${line("Simulated seasons + price fixes vs projection scoring", "simulated+fixes", "projection")}
${line("... in market-style rooms", "simulated+fixes", "projection", (r) => r.style === "market")}
${line("... in RB-heavy (JandO-like) rooms", "simulated+fixes", "projection", (r) => r.style !== "market")}
${line("Price fixes alone (best fit every pick)", "best-fit+fixes", "best-fit")}
${line("Today's chosen strategy vs plain best fit", "projection", "best-fit")}

## Strategies chosen

- Projection scoring: ${picks("projection")}
- Simulated seasons: ${picks("simulated")}
- Simulated seasons + price fixes: ${picks("simulated+fixes")}

## How each strategy really did (vs best fit every pick, points per season)

| Strategy | All rooms | Market rooms | RB-heavy rooms |
|---|---|---|---|
${PLAN_STRATEGIES.map((s) => {
  const a = effect(s.id, "best-fit"), b = effect(s.id, "best-fit", (r) => r.style === "market"), c = effect(s.id, "best-fit", (r) => r.style !== "market");
  const f = (e: { m: number }) => (e.m >= 0 ? "+" : "") + e.m.toFixed(1);
  return `| ${s.label} | ${f(a)} | ${f(b)} | ${f(c)} |`;
}).join("\n")}

Interpretation (written by hand after the 2026-12-03 run): see the "What it means" section in the committed doc.
`;
fs.writeFileSync(path.resolve(__dirname, "../../../docs/backtests/draft-rehearsal.md"), doc);
fs.writeFileSync(path.resolve(__dirname, "../../../research/draft-plan/rehearsal-rows.json"), JSON.stringify(rows));
console.log(doc);
