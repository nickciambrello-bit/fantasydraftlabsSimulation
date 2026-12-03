// Opponent-pick backtest: how well the draft model predicts what JandO's
// managers actually picked, in every past draft we can rebuild.
//
//   pnpm --filter @fantasy-labs/web backtest:picks     (needs Sleeper access; runs in GitHub Actions)
//
// For each real pick (keepers left out), we rebuild the board just before it:
// players already gone, that team's roster so far, and the market order from
// Sleeper's weeks 1-3 projections for that season in JandO scoring (the same
// value order the app uses). Each manager's habits come only from the OTHER
// seasons (leave one season out), so nothing is learned from the draft being
// tested. Then we score:
//   - log loss of the actual pick (lower is better), and top-1 / top-5 hit rates;
//   - Brier score of "is he still there at this team's next pick?" for the top
//     30 players, which is what Draft day shows while you wait.
// Writes backtest-out/opponent-picks.json and .md.

import { mkdirSync, writeFileSync } from "node:fs";
import {
  availabilityAtNextPick,
  leagueMarketOrder,
  opponentPickProbabilities,
  positionPickCurve,
  PICK_MODEL,
  replacementLevels,
  roundBucket,
  type ManagerProfile,
  type RoomPlayer,
} from "@fantasy-labs/engine";
import { fetchLeagueSeasonChain, fetchSleeperDraftPicks, fetchSleeperLeague, fetchSleeperRosters, type SleeperDraftPick } from "../lib/sleeper";
import { fetchWeekProjections, projectedPoints } from "../lib/sleeperSeason";

const START = process.env.JANDO_2026 ?? "1366915864577708032";
const DRAFTABLE = new Set(["QB", "RB", "WR", "TE", "K", "DEF"]);
type Model = typeof PICK_MODEL;
/** Pick model plus how far the board is bent toward the league's positional draft curve. */
type Config = Model & { blend: number };

type Season = {
  season: number;
  teams: number;
  rounds: number;
  picks: (SleeperDraftPick & { owner: string })[];
  /** Non-keeper players, best value first. */
  pool: RoomPlayer[];
  kept: RoomPlayer[];
};

async function loadSeason(leagueId: string, season: number): Promise<Season | null> {
  const [league, rosters, picks] = await Promise.all([fetchSleeperLeague(leagueId), fetchSleeperRosters(leagueId), fetchSleeperDraftPicks(leagueId)]);
  if (!picks.length) return null;
  const owner = new Map(rosters.map((r) => [r.roster_id, r.owner_id ?? `r${r.roster_id}`]));
  const scoring = league.scoring_settings ?? {};
  const slots = league.roster_positions ?? [];
  const teams = league.total_rosters ?? rosters.length;
  const rounds = Math.max(...picks.map((p) => p.round));

  // Market order: weeks 1-3 projections, averaged over the weeks a player is projected.
  const sums = new Map<string, { pts: number; n: number; name: string; position: string; team: string | null }>();
  for (const w of [1, 2, 3]) {
    const map = await fetchWeekProjections(season, w, true).catch(() => new Map());
    for (const p of map.values()) {
      if (!DRAFTABLE.has(p.position)) continue;
      const pts = projectedPoints(p.stats, scoring, p.position);
      if (pts <= 0) continue;
      const s = sums.get(p.playerId) ?? { pts: 0, n: 0, name: p.name, position: p.position, team: p.team };
      s.pts += pts;
      s.n += 1;
      sums.set(p.playerId, s);
    }
  }
  const all: RoomPlayer[] = [...sums].map(([id, s]) => ({ id, sleeper_player_id: id, name: s.name, position: s.position, team: s.team, weekly: s.pts / s.n, value: 0, rank: 0 }));
  if (all.length < 100) return null;
  const repl = replacementLevels(all, slots, teams);
  const score = (p: RoomPlayer) => (p.weekly - (repl[p.position ?? ""] ?? 0)) * (p.position === "K" || p.position === "DEF" ? 0.35 : 1);
  all.sort((a, b) => score(b) - score(a));
  // Drafted players Sleeper didn't project (hurt in camp, etc.) go to the end so every pick is on the board.
  const ids = new Set(all.map((p) => p.id));
  for (const p of picks)
    if (!ids.has(p.player_id)) {
      ids.add(p.player_id);
      all.push({ id: p.player_id, sleeper_player_id: p.player_id, name: `${p.metadata?.first_name ?? ""} ${p.metadata?.last_name ?? ""}`.trim(), position: p.metadata?.position ?? null, team: null, weekly: 0, value: 0, rank: 0 });
    }
  // Keepers aren't on the board, so they don't take a market rank.
  const kept = new Set(picks.filter((p) => p.is_keeper).map((p) => p.player_id));
  const pool = all.filter((p) => !kept.has(p.id));
  pool.forEach((p, i) => (p.rank = i + 1));
  const byId = new Map(all.map((p) => [p.id, p]));
  return {
    season,
    teams,
    rounds,
    picks: picks.sort((a, b) => a.pick_no - b.pick_no).map((p) => ({ ...p, owner: owner.get(p.roster_id) ?? String(p.roster_id) })),
    pool,
    kept: [...kept].map((id) => byId.get(id)!).filter(Boolean),
  };
}

/** Each manager's habits from every season except `skip`, plus the league-wide mix. */
function profilesExcept(seasons: Season[], skip: number): Record<string, ManagerProfile> {
  const out: Record<string, ManagerProfile> = {};
  const baseline = { early: {} as Record<string, number>, mid: {} as Record<string, number>, late: {} as Record<string, number> };
  for (const s of seasons) {
    if (s.season === skip) continue;
    for (const p of s.picks) {
      if (p.is_keeper || !p.metadata?.position) continue;
      const prof = (out[p.owner] ??= { key: p.owner, name: p.owner, early: {}, mid: {}, late: {}, keeper_rounds: [] });
      const b = roundBucket(p.round);
      prof[b][p.metadata.position] = (prof[b][p.metadata.position] ?? 0) + 1;
      baseline[b][p.metadata.position] = (baseline[b][p.metadata.position] ?? 0) + 1;
    }
  }
  for (const p of Object.values(out)) p.baseline = baseline;
  return out;
}

type Board = { available: RoomPlayer[]; rosters: Record<string, RoomPlayer[]>; byId: Map<string, RoomPlayer> };

/** Positional draft curve from every season except `skip`. */
function curveExcept(seasons: Season[], skip: number) {
  return positionPickCurve(seasons.filter((s) => s.season !== skip).map((s) => s.picks.filter((p) => !p.is_keeper).map((p) => p.metadata?.position ?? null)));
}

function startBoard(s: Season, curve: Record<string, number[]>, blend: number): Board {
  const ordered = leagueMarketOrder(s.pool, curve, blend);
  const byId = new Map([...ordered, ...s.kept].map((p) => [p.id, p]));
  const rosters: Record<string, RoomPlayer[]> = {};
  for (const p of s.picks) if (p.is_keeper) (rosters[p.owner] ??= []).push(byId.get(p.player_id)!);
  return { available: ordered, rosters, byId };
}

/** Log loss etc. of every real pick in `test`, with habits and the curve learned from `train` (minus the test season). */
function scoreLogLoss(seasons: Season[], cfg: Config, test: Season[] = seasons) {
  let ll = 0;
  let top1 = 0;
  let top5 = 0;
  let n = 0;
  let inPool = 0;
  for (const s of test) {
    const profiles = profilesExcept(seasons, s.season);
    const board = startBoard(s, curveExcept(seasons, s.season), cfg.blend);
    for (const pick of s.picks) {
      if (pick.is_keeper) continue;
      const roster = (board.rosters[pick.owner] ??= []);
      const probs = opponentPickProbabilities(board.available, roster, profiles[pick.owner] ?? null, pick.round, s.rounds, cfg);
      const p = probs.get(pick.player_id) ?? 0;
      if (p > 0) inPool += 1;
      ll += -Math.log(Math.max(p, 1e-4));
      const ranked = [...probs].sort((a, b) => b[1] - a[1]).map(([id]) => id);
      if (ranked[0] === pick.player_id) top1 += 1;
      if (ranked.slice(0, 5).includes(pick.player_id)) top5 += 1;
      n += 1;
      const player = board.byId.get(pick.player_id)!;
      roster.push(player);
      const at = board.available.indexOf(player);
      if (at >= 0) board.available.splice(at, 1);
    }
  }
  return { logLoss: ll / n, top1: top1 / n, top5: top5 / n, inPool: inPool / n, picks: n };
}

/** "Still there at this team's next pick?" for the top 30 players, after each of its picks. */
function scoreAvailability(seasons: Season[], cfg: Config, rollouts = 100) {
  const saved = { ...PICK_MODEL };
  const { blend, ...model } = cfg;
  Object.assign(PICK_MODEL, model);
  let brier = 0;
  let n = 0;
  const buckets = Array.from({ length: 10 }, () => ({ p: 0, hit: 0, n: 0 }));
  try {
    for (const s of seasons) {
      const profiles = profilesExcept(seasons, s.season);
      const board = startBoard(s, curveExcept(seasons, s.season), blend);
      const byId = board.byId;
      const live = s.picks.filter((p) => !p.is_keeper);
      for (let i = 0; i < live.length; i++) {
        const pick = live[i];
        const player = byId.get(pick.player_id)!;
        (board.rosters[pick.owner] ??= []).push(player);
        const at = board.available.indexOf(player);
        if (at >= 0) board.available.splice(at, 1);
        const nextIdx = live.findIndex((p, j) => j > i && p.owner === pick.owner);
        if (nextIdx < 0) continue;
        const ahead = live.slice(i + 1, nextIdx + 1).map((p) => ({ overall: p.pick_no, round: p.round, teamId: p.owner }));
        const res = availabilityAtNextPick({ available: board.available, rosters: board.rosters, picks: ahead, userTeam: pick.owner, profiles, rounds: s.rounds, rollouts, seed: `${s.season}|${i}` });
        const goneBefore = new Set(live.slice(i + 1, nextIdx).map((p) => p.player_id));
        for (const p of board.available.slice(0, 30)) {
          const prob = res.chance.get(p.id) ?? 0;
          const there = goneBefore.has(p.id) ? 0 : 1;
          brier += (prob - there) ** 2;
          n += 1;
          const b = buckets[Math.min(9, Math.floor(prob * 10))];
          b.p += prob;
          b.hit += there;
          b.n += 1;
        }
      }
    }
  } finally {
    Object.assign(PICK_MODEL, saved);
  }
  return { brier: brier / n, calls: n, calibration: buckets.filter((b) => b.n).map((b) => ({ predicted: b.p / b.n, actual: b.hit / b.n, n: b.n })) };
}

const r = (x: number, d = 3) => Math.round(x * 10 ** d) / 10 ** d;

async function main() {
  const chain = await fetchLeagueSeasonChain(START, 6);
  const seasons: Season[] = [];
  for (const l of chain) {
    const s = await loadSeason(l.league_id, Number(l.season)).catch((e) => {
      console.warn(`skip ${l.season}: ${e.message}`);
      return null;
    });
    if (s) seasons.push(s);
  }
  if (seasons.length < 2) throw new Error(`Need at least two drafts with projections, found ${seasons.length}.`);
  console.log(`Drafts: ${seasons.map((s) => `${s.season} (${s.picks.length} picks)`).join(", ")}`);

  const before: Config = { rankDecay: 8, prefPower: 1, prefSmoothing: 1, relativeToLeague: false, poolSize: 40, blend: 0 };
  const configs: Config[] = [];
  for (const blend of [0, 0.5, 0.75, 1])
    for (const rankDecay of [8, 15, 30, 45, 70])
      for (const poolSize of [40, 80, 120, 160])
        for (const prefPower of [0, 0.5, 1])
          for (const prefSmoothing of [1, 3])
            for (const relativeToLeague of [false, true]) {
              if (prefPower === 0 && (prefSmoothing !== 1 || relativeToLeague)) continue;
              configs.push({ rankDecay, prefPower, prefSmoothing, relativeToLeague, poolSize, blend });
            }
  const grid = configs.map((c) => ({ ...c, ...scoreLogLoss(seasons, c) })).sort((a, b) => a.logLoss - b.logLoss);
  const best = grid[0];
  const cfgOf = (g: Config): Config => ({ rankDecay: g.rankDecay, prefPower: g.prefPower, prefSmoothing: g.prefSmoothing, relativeToLeague: g.relativeToLeague, poolSize: g.poolSize, blend: g.blend });
  const bestModel = cfgOf(best);
  const marketOnly = grid.filter((g) => g.prefPower === 0 && g.blend === 0).sort((a, b) => a.logLoss - b.logLoss)[0];
  const valueOnly = grid.filter((g) => g.blend === 0)[0];

  // Honest check: each season scored with settings chosen on the other seasons only.
  const perSeason = seasons.map((s) => {
    const rest = seasons.filter((x) => x !== s);
    const tuned = cfgOf(configs.map((c) => ({ c, ll: scoreLogLoss(rest, c).logLoss })).sort((a, b) => a.ll - b.ll)[0].c);
    return { season: s.season, before: scoreLogLoss(seasons, before, [s]), tunedElsewhere: tuned, after: scoreLogLoss(seasons, tuned, [s]) };
  });

  const availBefore = scoreAvailability(seasons, before);
  const availAfter = scoreAvailability(seasons, bestModel);

  const report = {
    drafts: seasons.map((s) => ({ season: s.season, picks: s.picks.length, keepers: s.picks.filter((p) => p.is_keeper).length })),
    before: { ...before, ...scoreLogLoss(seasons, before) },
    marketOnly,
    valueOnly,
    best,
    top10: grid.slice(0, 10),
    perSeason,
    availability: { before: availBefore, after: availAfter },
  };
  mkdirSync("backtest-out", { recursive: true });
  writeFileSync("backtest-out/opponent-picks.json", JSON.stringify(report, null, 2));
  const row = (label: string, x: { logLoss: number; top1: number; top5: number; inPool: number }) => `| ${label} | ${r(x.logLoss)} | ${r(x.top1 * 100, 1)}% | ${r(x.top5 * 100, 1)}% | ${r(x.inPool * 100, 1)}% |`;
  const desc = (g: Config) => `decay ${g.rankDecay}, top ${g.poolSize}, habits x${g.prefPower}${g.prefPower ? `, s${g.prefSmoothing}, ${g.relativeToLeague ? "vs league" : "raw"}` : ""}, curve ${g.blend}`;
  const md = [
    `# Opponent-pick backtest`,
    ``,
    `Drafts: ${report.drafts.map((d) => `${d.season} (${d.picks} picks, ${d.keepers} keepers)`).join(", ")}. Picks scored: ${report.before.picks}.`,
    ``,
    `| Model | Log loss (lower better) | Top-1 | Top-5 | Actual pick in the considered pool |`,
    `| --- | --- | --- | --- | --- |`,
    row(`Before (${desc(before)})`, report.before),
    row(`Value order, no habits (${desc(marketOnly)})`, marketOnly),
    row(`Best on value order (${desc(valueOnly)})`, valueOnly),
    row(`Best (${desc(best)})`, best),
    ``,
    `Each season scored with settings tuned on the other seasons only:`,
    ``,
    `| Season | Before log loss | After log loss | Settings used |`,
    `| --- | --- | --- | --- |`,
    ...perSeason.map((p) => `| ${p.season} | ${r(p.before.logLoss)} | ${r(p.after.logLoss)} | ${desc(p.tunedElsewhere)} |`),
    ``,
    `"Still there at your next pick" (top 30 players after each pick, ${availBefore.calls} calls):`,
    ``,
    `| Model | Brier (lower better) |`,
    `| --- | --- |`,
    `| Before | ${r(availBefore.brier, 4)} |`,
    `| After | ${r(availAfter.brier, 4)} |`,
    ``,
    `Calibration after (predicted chance vs how often he was actually there):`,
    ``,
    `| Predicted | Actual | Calls |`,
    `| --- | --- | --- |`,
    ...availAfter.calibration.map((c) => `| ${r(c.predicted * 100, 0)}% | ${r(c.actual * 100, 0)}% | ${c.n} |`),
    ``,
    `Calibration before:`,
    ``,
    `| Predicted | Actual | Calls |`,
    `| --- | --- | --- |`,
    ...availBefore.calibration.map((c) => `| ${r(c.predicted * 100, 0)}% | ${r(c.actual * 100, 0)}% | ${c.n} |`),
    ``,
    `Top 10 settings:`,
    ``,
    `| Settings | Log loss | Top-1 | Top-5 |`,
    `| --- | --- | --- | --- |`,
    ...grid.slice(0, 10).map((g) => `| ${desc(g)} | ${r(g.logLoss)} | ${r(g.top1 * 100, 1)}% | ${r(g.top5 * 100, 1)}% |`),
  ].join("\n");
  writeFileSync("backtest-out/opponent-picks.md", md);
  console.log(md);
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
