// Backtest: lineup advice once some games have been played (docs/backtests/locked-lineups.md).
//
//   NODE_USE_ENV_PROXY=1 pnpm --filter @fantasy-labs/web exec vite-node scripts/backtest-locked-lineups.ts
//
// Replays JandO's finished weeks (2025 and 2026) as of Sunday morning: every
// game dated before Sunday (Thursday, Friday, Saturday) is over. For each team:
//  - old: advice ignores that those games happened (projections for everyone,
//    free to move anyone), as the app did before this fix;
//  - new: those players are locked where the team had them and count their real points.
// Graded on: moves Sleeper would refuse (benching a player who already played, or
// starting one from the bench), and the win chance against the real result (Brier).
// Also checks that before any game kicks off, the advice is unchanged.

import { startSitAdvice, type WeeklyPlayer } from "@fantasy-labs/engine";
import { fetchSleeperLeague } from "../lib/sleeper";
import { fetchMatchups, fetchWeekProjections, projectedPoints, type SleeperMatchup } from "../lib/sleeperSeason";

// Sleeper's projections host isn't reachable from every sandbox; the .app host serves the same data.
const realFetch = globalThis.fetch;
globalThis.fetch = ((url: string | URL | Request, init?: RequestInit) =>
  realFetch(typeof url === "string" ? url.replace("api.sleeper.com", "api.sleeper.app") : url, init)) as typeof fetch;

const LEAGUES = [
  { season: 2025, id: "1235663542716223488" },
  { season: 2026, id: "1366915864577708032" },
];
const SIMS = Number(process.env.SIMS ?? 2000);
const r = (n: number, d = 3) => Math.round(n * 10 ** d) / 10 ** d;

type Game = { week: number; home: string; away: string; date: string; status: string };

// "Old" = the engine before this fix. OLD_ENGINE=path loads a copy of the old matchup.ts to prove pre-game
// advice is unchanged; without it, old = today's engine with no lineup passed and no lock flags (same thing).
type Advise = typeof startSitAdvice;
let oldStartSitAdvice: Advise = (roster, slots, opp, o) =>
  startSitAdvice(roster.map(({ locked, actual, final, ...p }) => p), slots, opp.map(({ locked, actual, final, ...p }) => p), { sims: o?.sims, seed: o?.seed });

async function main() {
  if (process.env.OLD_ENGINE) oldStartSitAdvice = (await import(process.env.OLD_ENGINE)).startSitAdvice;
  const out = { teamWeeks: 0, withEarly: 0, oldIllegal: 0, newIllegal: 0, briarOld: 0, briarNew: 0, n: 0, preGameSame: 0, preGameN: 0, ptsOld: 0, ptsNew: 0, legalN: 0, legalOld: 0, legalNew: 0 };
  for (const L of LEAGUES) {
    const league = await fetchSleeperLeague(L.id);
    const slots = league.roster_positions ?? [];
    const scoring = league.scoring_settings ?? {};
    const sched: Game[] = await (await realFetch(`https://api.sleeper.app/schedule/nfl/regular/${L.season}`)).json();
    const lastRegular = (league.settings?.playoff_week_start ?? 15) - 1;
    for (let w = 1; w <= lastRegular; w++) {
      const games = sched.filter((g) => g.week === w);
      if (!games.length || games.some((g) => g.status !== "complete")) continue;
      const sunday = games.map((g) => g.date).sort().find((d) => new Date(`${d}T12:00:00Z`).getUTCDay() === 0);
      const early = new Set(games.filter((g) => sunday && g.date < sunday).flatMap((g) => [g.home, g.away]));
      const [matchups, proj] = await Promise.all([fetchMatchups(L.id, w), fetchWeekProjections(L.season, w)]);
      const player = (m: SleeperMatchup, id: string, lockEarly: boolean): WeeklyPlayer => {
        const p = proj.get(id);
        const base: WeeklyPlayer = { id, position: p?.position ?? "?", projection: p ? projectedPoints(p.stats, scoring, p.position, p.ours, p.espnStats) : 0 };
        if (!lockEarly || !p?.team || !early.has(p.team)) return base;
        return { ...base, locked: true, actual: m.players_points?.[id] ?? 0, final: true };
      };
      const starters = (m: SleeperMatchup) => (m.starters ?? []).filter((id) => id && id !== "0");
      for (const m of matchups) {
        if (!m.matchup_id) continue;
        const opp = matchups.find((x) => x.matchup_id === m.matchup_id && x.roster_id !== m.roster_id);
        if (!opp || m.points == null || opp.points == null) continue;
        out.teamWeeks++;
        const won = m.points > opp.points ? 1 : m.points < opp.points ? 0 : 0.5;
        const seed = `${L.id}|${w}|lock`;

        // Before kickoff: new code gives the same advice as the old.
        const pre = (m.players ?? []).map((id) => player(m, id, false));
        const preOpp = starters(opp).map((id) => player(opp, id, false));
        const a = startSitAdvice(pre, slots, preOpp, { sims: 500, seed, current: m.starters });
        const b = oldStartSitAdvice(pre, slots, preOpp, { sims: 500, seed });
        out.preGameN++;
        if (a.winPct === b.winPct && a.lineup.map((s) => s.player?.id).join() === b.lineup.map((s) => s.player?.id).join()) out.preGameSame++;

        const mineLocked = (m.players ?? []).map((id) => player(m, id, true));
        if (!mineLocked.some((p) => p.locked)) continue;
        out.withEarly++;
        const oppLocked = starters(opp).map((id) => player(opp, id, true));
        const set = new Set(starters(m));
        const illegal = (lineup: { player: WeeklyPlayer | null }[]) => {
          const ids = new Set(lineup.flatMap((s) => (s.player ? [s.player.id] : [])));
          return mineLocked.some((p) => p.locked && (set.has(p.id) !== ids.has(p.id)));
        };
        const oldAdvice = oldStartSitAdvice(pre, slots, preOpp, { sims: SIMS, seed });
        const newAdvice = startSitAdvice(mineLocked, slots, oppLocked, { sims: SIMS, seed, current: m.starters });
        if (illegal(oldAdvice.lineup)) out.oldIllegal++;
        if (illegal(newAdvice.lineup)) out.newIllegal++;
        out.briarOld += (oldAdvice.winPct / 100 - won) ** 2;
        out.briarNew += (newAdvice.winPct / 100 - won) ** 2;
        out.n++;
        const actualOf = (lineup: { player: WeeklyPlayer | null }[]) => lineup.reduce((s, x) => s + (x.player ? m.players_points?.[x.player.id] ?? 0 : 0), 0);
        out.ptsOld += actualOf(oldAdvice.lineup);
        out.ptsNew += actualOf(newAdvice.lineup);
        if (!illegal(oldAdvice.lineup)) {
          out.legalN++;
          out.legalOld += actualOf(oldAdvice.lineup);
          out.legalNew += actualOf(newAdvice.lineup);
        }
      }
    }
  }
  console.log(JSON.stringify({
    teamWeeks: out.teamWeeks,
    preGameIdentical: `${out.preGameSame}/${out.preGameN}`,
    teamWeeksWithAPlayerFromAnEarlyGame: out.withEarly,
    adviceSleeperWouldRefuse: { old: out.oldIllegal, new: out.newIllegal },
    sundayMorningWinChanceBrier: { old: r(out.briarOld / out.n, 4), new: r(out.briarNew / out.n, 4) },
    avgActualPointsOfAdvisedLineup: { old: r(out.ptsOld / out.n, 2), new: r(out.ptsNew / out.n, 2), note: "old includes lineups Sleeper would refuse" },
    sameWhenOldWasAllowed: { weeks: out.legalN, old: r(out.legalOld / out.legalN, 2), new: r(out.legalNew / out.legalN, 2) },
  }, null, 2));
}

main().catch((e) => { console.error(e); process.exit(1); });
