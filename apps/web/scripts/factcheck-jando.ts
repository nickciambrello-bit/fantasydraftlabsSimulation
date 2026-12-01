// Fact-check: replay JandO's 2025 and 2026 seasons week by week and compare
// what the app's tools would have said with what actually happened.
//
//   pnpm --filter @fantasy-labs/web factcheck            (needs Sleeper access; runs in GitHub Actions)
//
// Writes factcheck-out/report.json and factcheck-out/report.md.
//
// Caveat: Sleeper serves past weeks' projections as last updated, and the
// injury status attached to them is today's, not that week's. So projections
// are used as-is (no "Out = 0"), and players ruled out late may still carry a
// projection. The forward-looking ledger doesn't have this problem.

import { mkdirSync, writeFileSync } from "node:fs";
import {
  bestProjectedLineup,
  brierScore,
  calibrationTable,
  faabBidAdvice,
  fitPositionScale,
  fitShrink,
  pointErrors,
  shrinkProbability,
  simulateMatchup,
  simulateRestOfSeason,
  startSitAdvice,
  type LeagueTeam,
  type PointCall,
  type ProbCall,
  type SimWeek,
  type WeeklyPlayer,
} from "@fantasy-labs/engine";
import { loadClaims } from "../lib/faabClaims";
import { fetchSleeperLeague, fetchSleeperRosters } from "../lib/sleeper";
import { currentWeek, fetchMatchups, fetchNflState, fetchWeekProjections, fetchWinnersBracket, statPoints, type SleeperMatchup, type WeekProjection } from "../lib/sleeperSeason";

const GRID = Array.from({ length: 50 }, (_, i) => Math.round((0.5 + i * 0.01) * 100) / 100);

const LEAGUES = [
  { season: 2025, id: process.env.JANDO_2025 ?? "1235663542716223488" },
  { season: 2026, id: process.env.JANDO_2026 ?? "1366915864577708032" },
];

type MatchCall = ProbCall & { season: number; week: number; roster: number };
type SsCall = { season: number; week: number; roster: number; recommended: number; started: number; projectionLineup: number; differed: boolean };
type PlayoffCall = { season: number; week: number; roster: number; p: number; pPoints: number; happened: boolean; titleP: number; champion: boolean };

const sum = (xs: number[]) => xs.reduce((a, b) => a + b, 0);
const r = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;

async function main() {
  const state = await fetchNflState();
  const nowWeek = currentWeek(state);
  const matchCalls: MatchCall[] = [];
  const pointCalls: (PointCall & { season: number; week: number })[] = [];
  const ssCalls: SsCall[] = [];
  const playoffCalls: PlayoffCall[] = [];
  const notes: string[] = [];

  for (const L of LEAGUES) {
    const league = await fetchSleeperLeague(L.id);
    const scoring = league.scoring_settings ?? {};
    const slots = league.roster_positions ?? [];
    const settings = league.settings ?? {};
    const playoffStart = settings.playoff_week_start || 15;
    const playoffTeams = settings.playoff_teams || 6;
    const rounds = Math.ceil(Math.log2(Math.max(2, playoffTeams)));
    const lastDone = L.season < Number(state.season) ? playoffStart + rounds - 1 : Math.min(playoffStart + rounds - 1, nowWeek - 1);
    const weeks = Array.from({ length: playoffStart + rounds - 1 }, (_, i) => i + 1);
    const projections = new Map<number, Map<string, WeekProjection>>();
    const matchups = new Map<number, SleeperMatchup[]>();
    await Promise.all(
      weeks.map(async (w) => {
        projections.set(w, await fetchWeekProjections(L.season, w, true).catch(() => new Map()));
        matchups.set(w, await fetchMatchups(L.id, w));
      })
    );
    const pts = (w: number, id: string) => {
      const p = projections.get(w)?.get(id);
      return p ? statPoints(p.stats, scoring, p.position) : 0;
    };
    const player = (w: number, id: string): WeeklyPlayer => ({ id, position: projections.get(w)?.get(id)?.position ?? "?", projection: pts(w, id) });
    notes.push(`${L.season}: league ${L.id}, ${league.total_rosters} teams, playoffs from week ${playoffStart} (${playoffTeams} teams), weeks graded 1-${Math.min(lastDone, playoffStart - 1)}.`);

    // ---- weekly calls (regular season only: playoff matchups depend on the bracket)
    for (let w = 1; w <= Math.min(lastDone, playoffStart - 1); w++) {
      const list = matchups.get(w) ?? [];
      const pairs = new Map<number, SleeperMatchup[]>();
      for (const m of list) if (m.matchup_id) pairs.set(m.matchup_id, [...(pairs.get(m.matchup_id) ?? []), m]);
      for (const pair of pairs.values()) {
        if (pair.length !== 2 || pair.some((m) => !m.points)) continue;
        const starters = (m: SleeperMatchup) => (m.starters ?? []).filter((x) => x && x !== "0");
        const [a, b] = pair;
        const res = simulateMatchup(starters(a).map((id) => player(w, id)), starters(b).map((id) => player(w, id)), { sims: 4000, seed: `${L.id}|${w}` });
        if (a.points !== b.points) {
          matchCalls.push({ season: L.season, week: w, roster: a.roster_id, p: res.winPct / 100, happened: a.points! > b.points! });
          matchCalls.push({ season: L.season, week: w, roster: b.roster_id, p: 1 - res.winPct / 100, happened: b.points! > a.points! });
        }
        for (const m of pair) {
          const actual = m.players_points ?? {};
          for (const id of starters(m)) {
            const pp = player(w, id);
            if (pp.projection > 0 && typeof actual[id] === "number") pointCalls.push({ season: L.season, week: w, position: pp.position, projected: pp.projection, actual: actual[id] });
          }
          const other = m === a ? b : a;
          const roster = (m.players ?? []).map((id) => player(w, id));
          const advice = startSitAdvice(roster, slots, starters(other).map((id) => player(w, id)), { sims: 2000, seed: `${L.id}|${w}|ss` });
          const rec = advice.lineup.flatMap((s) => (s.player ? [s.player.id] : []));
          const byProj = bestProjectedLineup(roster, slots).flatMap((s) => (s.player ? [s.player.id] : []));
          const set = starters(m);
          ssCalls.push({
            season: L.season,
            week: w,
            roster: m.roster_id,
            recommended: sum(rec.map((id) => actual[id] ?? 0)),
            started: sum(set.map((id) => actual[id] ?? 0)),
            projectionLineup: sum(byProj.map((id) => actual[id] ?? 0)),
            differed: rec.some((id) => !set.includes(id)),
          });
        }
      }
    }

    // ---- playoff and title odds at checkpoints (graded once the bracket exists)
    const bracket = await fetchWinnersBracket(L.id);
    const field = new Set<number>();
    for (const m of bracket) for (const t of [m.t1, m.t2]) if (typeof t === "number") field.add(t);
    const final = bracket.find((m) => m.p === 1 && typeof m.w === "number");
    if (!field.size || lastDone < playoffStart - 1) notes.push(`${L.season}: regular season not over, so playoff odds can't be graded yet.`);
    else {
      const final14 = (matchups.get(playoffStart - 1) ?? []).map((m) => m.roster_id);
      const standings = new Map<number, { w: number; pf: number }>();
      for (let w = 1; w < playoffStart; w++) {
        const list = matchups.get(w) ?? [];
        for (const m of list) {
          const o = list.find((x) => x.matchup_id === m.matchup_id && x.roster_id !== m.roster_id);
          const st = standings.get(m.roster_id) ?? { w: 0, pf: 0 };
          st.pf += m.points ?? 0;
          if (o && (m.points ?? 0) > (o.points ?? 0)) st.w++;
          standings.set(m.roster_id, st);
        }
      }
      notes.push(
        `${L.season} final regular season (roster: wins, points, made playoffs): ` +
          [...standings.entries()].sort((a, b) => b[1].w - a[1].w || b[1].pf - a[1].pf).map(([id, st]) => `${id}: ${st.w}, ${Math.round(st.pf)}, ${field.has(id) ? "in" : "out"}`).join("; ") +
          (final14.length ? "" : "")
      );
    }
    const rosters = await fetchSleeperRosters(L.id);
    for (const k of [4, 6, 8, 10, 12, 14]) {
      if (!field.size || lastDone < playoffStart - 1 || k > playoffStart - 1) continue;
      const record = new Map<string, { w: number; l: number; t: number; pf: number }>();
      for (const r0 of rosters) record.set(String(r0.roster_id), { w: 0, l: 0, t: 0, pf: 0 });
      for (let w = 1; w < k; w++) {
        const list = matchups.get(w) ?? [];
        for (const m of list) {
          const opp = list.find((o) => o.matchup_id === m.matchup_id && o.roster_id !== m.roster_id);
          const rec = record.get(String(m.roster_id))!;
          rec.pf += m.points ?? 0;
          if (!opp) continue;
          if ((m.points ?? 0) > (opp.points ?? 0)) rec.w++;
          else if ((m.points ?? 0) < (opp.points ?? 0)) rec.l++;
          else rec.t++;
        }
      }
      const at = matchups.get(k) ?? [];
      const teams: LeagueTeam[] = at.map((m) => {
        const rec = record.get(String(m.roster_id))!;
        return { id: String(m.roster_id), players: (m.players ?? []).map((id) => ({ id, position: projections.get(k)?.get(id)?.position ?? "?" })), wins: rec.w, losses: rec.l, ties: rec.t, pointsFor: rec.pf };
      });
      const simWeek = (w: number, regular: boolean): SimWeek => {
        const pairs = new Map<number, string[]>();
        if (regular) for (const m of matchups.get(w) ?? []) if (m.matchup_id) pairs.set(m.matchup_id, [...(pairs.get(m.matchup_id) ?? []), String(m.roster_id)]);
        return {
          week: w,
          projections: new Map([...(projections.get(w)?.keys() ?? [])].map((id) => [id, pts(w, id)])),
          matchups: [...pairs.values()].filter((p) => p.length === 2).map((p) => [p[0], p[1]] as [string, string]),
        };
      };
      const regularWeeks = Array.from({ length: playoffStart - k }, (_, i) => simWeek(k + i, true));
      const playoffWeeks = Array.from({ length: rounds }, (_, i) => simWeek(playoffStart + i, false));
      const base = { slots, playoffTeams, regularWeeks, playoffWeeks, sims: 3000, seed: `${L.id}|${k}|po` };
      const plain = simulateRestOfSeason(teams, base);
      const byPoints = simulateRestOfSeason(teams, { ...base, pointsSeeds: 1 });
      for (const o of plain) {
        const alt = byPoints.find((x) => x.id === o.id)!;
        playoffCalls.push({
          season: L.season,
          week: k,
          roster: Number(o.id),
          p: o.playoffPct / 100,
          pPoints: alt.playoffPct / 100,
          happened: field.has(Number(o.id)),
          titleP: alt.champPct / 100,
          champion: final ? final.w === Number(o.id) : false,
        });
      }
    }
  }

  // ---- FAAB: predict every winning claim from the claims before it
  const league26 = await fetchSleeperLeague(LEAGUES[1].id);
  const claims = await loadClaims(LEAGUES[1].id, Math.min(18, nowWeek), league26.settings?.waiver_budget || 100, league26.scoring_settings ?? {});
  const faab = claims
    .filter((c) => c.won && (c.season === 2025 || c.season === 2026))
    .map((c) => {
      const earlier = claims.filter((x) => x.season < c.season || (x.season === c.season && x.week < c.week));
      const target = { season: c.season, week: c.week, position: c.position, posRank: c.posRank };
      const raw = faabBidAdvice(earlier, target, { budget: c.budget, calibrated: false, confidences: GRID });
      const now = faabBidAdvice(earlier, target, { budget: c.budget });
      const rawBid = (q: number) => raw.bids.find((b) => Math.abs(b.confidence - q) < 1e-9)?.dollars ?? null;
      const bid = (q: number) => now.bids.find((b) => b.confidence === q)?.dollars ?? null;
      return { season: c.season, week: c.week, bid: c.bid, budget: c.budget, b50: rawBid(0.5), b75: rawBid(0.75), b90: rawBid(0.9), c50: bid(0.5), c75: bid(0.75), c90: bid(0.9), grid: GRID.map(rawBid) };
    })
    .filter((x) => x.b50 !== null && x.bid > 0);
  // Which raw quantile actually wins t of the time, fit on 2025 claims.
  const gridRate = (gi: number, season?: number) => {
    const list = faab.filter((x) => !season || x.season === season);
    return list.length ? list.filter((x) => (x.grid[gi] ?? 0) > x.bid).length / list.length : 0;
  };
  const fitQuantile = (t: number, season?: number) => GRID[GRID.findIndex((_, gi) => gridRate(gi, season) >= t)] ?? GRID[GRID.length - 1];
  const faabFit2025 = { "0.50": fitQuantile(0.5, 2025), "0.75": fitQuantile(0.75, 2025), "0.90": fitQuantile(0.9, 2025) };
  const faabFitAll = { "0.50": fitQuantile(0.5), "0.75": fitQuantile(0.75), "0.90": fitQuantile(0.9) };
  const testRate = (q: number, season: number) => gridRate(GRID.findIndex((g) => Math.abs(g - q) < 1e-9), season);
  const faabTest2026 = Object.fromEntries(Object.entries(faabFit2025).map(([t, q]) => [t, { quantile: q, wonRaw2026: testRate(Number(t), 2026), wonFitted2026: testRate(q, 2026) }]));
  const faabRateNow = (key: "c50" | "c75" | "c90") => (faab.length ? faab.filter((x) => (x[key] ?? 0) > x.bid).length / faab.length : null);
  const faabRate = (key: "b50" | "b75" | "b90", season?: number) => {
    const list = faab.filter((x) => !season || x.season === season);
    return list.length ? list.filter((x) => (x[key] ?? 0) > x.bid).length / list.length : null;
  };

  // ---- corrections: fit on 2025, check on 2026 (out of sample)
  const m25 = matchCalls.filter((c) => c.season === 2025);
  const m26 = matchCalls.filter((c) => c.season === 2026);
  const shrink = fitShrink(m25);
  const shrunk26 = m26.map((c) => ({ ...c, p: shrinkProbability(c.p, shrink.k) }));
  const p25 = pointCalls.filter((c) => c.season === 2025);
  const p26 = pointCalls.filter((c) => c.season === 2026);
  const scale = fitPositionScale(p25);
  const scaled26 = p26.map((c) => ({ ...c, projected: c.projected * (scale[c.position] ?? 1) }));
  const shrinkAll = fitShrink(matchCalls);
  const picked = Object.fromEntries(Object.entries(scale).filter(([pos]) => pos === "WR" || pos === "K"));
  const picked26 = p26.map((c) => ({ ...c, projected: c.projected * (picked[c.position] ?? 1) }));
  const scaleAll = fitPositionScale(pointCalls);

  const favorite = (calls: ProbCall[]) => {
    const d = calls.filter((c) => c.p !== 0.5);
    return d.length ? d.filter((c) => (c.p > 0.5) === c.happened).length / d.length : null;
  };
  const ssSummary = (season: number) => {
    const list = ssCalls.filter((c) => c.season === season);
    const diff = list.filter((c) => c.differed);
    return {
      teamWeeks: list.length,
      differed: diff.length,
      recommendedBetter: diff.filter((c) => c.recommended > c.started).length,
      recommendedWorse: diff.filter((c) => c.recommended < c.started).length,
      avgGainWhenDiffered: diff.length ? sum(diff.map((c) => c.recommended - c.started)) / diff.length : null,
      avgVsProjectionLineup: list.length ? sum(list.map((c) => c.recommended - c.projectionLineup)) / list.length : null,
    };
  };
  const po = (season: number, key: "p" | "pPoints") => playoffCalls.filter((c) => c.season === season).map((c) => ({ p: c[key], happened: c.happened }));

  const report = {
    generatedAt: new Date().toISOString(),
    notes,
    matchups: Object.fromEntries(
      [2025, 2026].map((s) => {
        const calls = matchCalls.filter((c) => c.season === s);
        return [s, { calls: calls.length, brier: r(brierScore(calls)), favoriteRight: favorite(calls), calibration: calibrationTable(calls) }];
      })
    ),
    projections: { 2025: pointErrors(p25), 2026: pointErrors(p26) },
    startSit: { 2025: ssSummary(2025), 2026: ssSummary(2026) },
    playoffs: Object.fromEntries(
      [2025, 2026].map((s) => [
        s,
        { calls: po(s, "p").length, brierRecordOnly: r(brierScore(po(s, "p"))), brierWithPointsSeed: r(brierScore(po(s, "pPoints"))), byWeek: playoffCalls.filter((c) => c.season === s) },
      ])
    ),
    faab: { fit2025: faabFit2025, fitAll: faabFitAll, test2026: faabTest2026, withCurrentCorrection: { won50: faabRateNow("c50"), won75: faabRateNow("c75"), won90: faabRateNow("c90") }, claims: faab.length, won50: faabRate("b50"), won75: faabRate("b75"), won90: faabRate("b90"), by2026: { won50: faabRate("b50", 2026), won75: faabRate("b75", 2026), won90: faabRate("b90", 2026) } },
    corrections: {
      winShrinkFit2025: shrink,
      winShrinkTest2026: { before: r(brierScore(m26)), after: r(brierScore(shrunk26)), favoriteRight: favorite(m26) },
      winShrinkAllSeasons: shrinkAll,
      positionScaleFit2025: scale,
      positionScaleTest2026: { before: pointErrors(p26), after: pointErrors(scaled26) },
      positionScaleAllSeasons: scaleAll,
      wrAndKOnly2025: picked,
      wrAndKOnlyTest2026: pointErrors(picked26),
    },
  };

  mkdirSync("factcheck-out", { recursive: true });
  writeFileSync("factcheck-out/report.json", JSON.stringify(report, null, 2));
  const pc = (n: number | null | undefined) => (n === null || n === undefined ? "–" : `${Math.round(n * 100)}%`);
  const f1 = (n: number | null | undefined) => (n === null || n === undefined ? "–" : n.toFixed(2));
  const md: string[] = ["# JandO fact-check", "", `Generated ${report.generatedAt}.`, "", ...notes.map((n) => `- ${n}`), ""];
  md.push("## Matchup win chances", "", "| Season | Calls | Favorite won | Brier |", "|---|---|---|---|");
  for (const s of [2025, 2026]) {
    const m = report.matchups[s as 2025];
    md.push(`| ${s} | ${m.calls} | ${pc(m.favoriteRight)} | ${f1(m.brier)} |`);
  }
  md.push("", "| We said | Calls | Happened |", "|---|---|---|");
  for (const c of calibrationTable(matchCalls)) md.push(`| ${Math.round(c.from * 100)}-${Math.round(c.to * 100)}% (avg ${pc(c.predicted)}) | ${c.n} | ${pc(c.actual)} |`);
  md.push("", "## Starter projections (Sleeper, league scoring)", "", "| Season | Pos | Games | Projected | Scored | Avg miss |", "|---|---|---|---|---|---|");
  for (const s of [2025, 2026]) for (const row of report.projections[s as 2025]) md.push(`| ${s} | ${row.position} | ${row.n} | ${f1(row.projectedAvg)} | ${f1(row.actualAvg)} | ${f1(row.mae)} |`);
  md.push("", "## Start/sit", "", "| Season | Team-weeks | Differed from set lineup | Ours scored more | Ours scored less | Avg gain when differed | Ours vs projection-only lineup |", "|---|---|---|---|---|---|---|");
  for (const s of [2025, 2026]) {
    const x = report.startSit[s as 2025];
    md.push(`| ${s} | ${x.teamWeeks} | ${x.differed} | ${x.recommendedBetter} | ${x.recommendedWorse} | ${f1(x.avgGainWhenDiffered)} | ${f1(x.avgVsProjectionLineup)} |`);
  }
  md.push("", "## Playoff odds", "", "| Season | Calls | Brier (record seeding) | Brier (7 by record + 1 by points) |", "|---|---|---|---|");
  for (const s of [2025, 2026]) {
    const x = report.playoffs[s as 2025];
    md.push(`| ${s} | ${x.calls} | ${f1(x.brierRecordOnly)} | ${f1(x.brierWithPointsSeed)} |`);
  }
  md.push("", "## FAAB", "", `${faab.length} winning claims predicted from earlier claims only. Our bid beat the winning bid: 50% bid ${pc(report.faab.won50)}, 75% bid ${pc(report.faab.won75)}, 90% bid ${pc(report.faab.won90)}.`);
  md.push("", "## Corrections (fit on 2025, tested on 2026)", "");
  md.push(`- Win-chance shrink k=${shrink.k} (2025 Brier ${f1(shrink.before)} -> ${f1(shrink.after)}); 2026 out of sample ${f1(report.corrections.winShrinkTest2026.before)} -> ${f1(report.corrections.winShrinkTest2026.after)}. Both seasons: k=${shrinkAll.k}.`);
  md.push(`- Position scale (2025 fit): ${JSON.stringify(scale)}; both seasons: ${JSON.stringify(scaleAll)}.`);
  const all26b = report.corrections.positionScaleTest2026.before.find((x) => x.position === "All");
  const all26a = report.corrections.positionScaleTest2026.after.find((x) => x.position === "All");
  md.push(`- 2026 avg miss ${f1(all26b?.mae)} -> ${f1(all26a?.mae)}, bias ${f1(all26b?.bias)} -> ${f1(all26a?.bias)}.`);
  const pk = pointErrors(picked26).find((x) => x.position === "All");
  md.push(`- WR and K only (2025 fit ${JSON.stringify(picked)}): 2026 avg miss ${f1(all26b?.mae)} -> ${f1(pk?.mae)}, bias ${f1(all26b?.bias)} -> ${f1(pk?.bias)}.`);
  md.push(`- FAAB quantiles fit on 2025: ${JSON.stringify(faabFit2025)} (all claims: ${JSON.stringify(faabFitAll)}); 2026 test: ${JSON.stringify(faabTest2026)}. With the correction now in the engine: 50% bid ${pc(report.faab.withCurrentCorrection.won50)}, 75% ${pc(report.faab.withCurrentCorrection.won75)}, 90% ${pc(report.faab.withCurrentCorrection.won90)}.`);
  writeFileSync("factcheck-out/report.md", md.join("\n") + "\n");
  console.log(md.join("\n"));
  console.log("JSON-SUMMARY " + JSON.stringify({ corrections: report.corrections, faab: report.faab, startSit: report.startSit, playoffs: Object.fromEntries(Object.entries(report.playoffs).map(([k, v]) => [k, { ...v, byWeek: v.byWeek.filter((c) => c.week >= 12) }])) }));
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
