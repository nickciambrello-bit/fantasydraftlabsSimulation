// Draft-night dress rehearsal, end to end: runs JandO's real Sleeper drafts
// through Draft day's rehearsal mode with the live draft coach making every
// one of your picks, exactly as the page does (same setup, same board, same
// coach settings), and checks that the whole draft plays through.
//
//   pnpm --filter @fantasy-labs/web rehearse          (needs Sleeper access; runs in GitHub Actions)
//
// Env: JANDO_2026 (league id), REHEARSE_TEAM (roster id to draft for, default 5).
// Writes rehearsal-out/report.json and report.md.
//
// This proves the flow and the coach's speed. It is NOT an accuracy test:
// player values are today's, so for past drafts the coach drafts with
// hindsight and its roster beating the real one means little.

import { mkdirSync, writeFileSync } from "node:fs";
import { availabilityAtNextPick, recommendPick } from "@fantasy-labs/engine";
import { buildDraftRoomSetup } from "../lib/draftSetup";
import { fetchDraftFeed } from "../lib/draftDiscovery";
import { buildLiveState, buildPool } from "../lib/liveDraft";
import { playRehearsal, rehearsalReport, type MyRehearsalPick } from "../lib/rehearsal";
import { fetchLeagueSeasonChain, fetchSleeperDrafts } from "../lib/sleeper";

const START = process.env.JANDO_2026 ?? "1366915864577708032";
const TEAM = process.env.REHEARSE_TEAM ?? "5";

type Row = {
  season: string;
  draftId: string;
  opponents: "real" | "habits";
  picks: number;
  myPicks: number;
  changed: number;
  done: boolean;
  coachMsAvg: number;
  coachMsMax: number;
  waitMsAvg: number;
  myScore: number;
  realScore: number | null;
  myTitlePct: number | null;
  realTitlePct: number | null;
  error?: string;
};

async function main() {
  const setup = await buildDraftRoomSetup({ sleeperLeagueId: START, seed: "rehearsal-e2e|draft-room", leagueName: "JandO" });
  const pool = buildPool(setup);
  const chain = await fetchLeagueSeasonChain(START, 5);
  const leagueIds = chain.map((l) => l.league_id);
  const rows: Row[] = [];

  for (const league of chain) {
    for (const d of await fetchSleeperDrafts(league.league_id)) {
      const feed = await fetchDraftFeed(d.draft_id);
      if (!feed || feed.draft.status !== "complete") continue;
      for (const opponents of ["real", "habits"] as const) {
        const row: Row = { season: feed.draft.season, draftId: d.draft_id, opponents, picks: 0, myPicks: 0, changed: 0, done: false, coachMsAvg: 0, coachMsMax: 0, waitMsAvg: 0, myScore: 0, realScore: null, myTitlePct: null, realTitlePct: null };
        try {
          const mine: Record<number, MyRehearsalPick> = {};
          const coachMs: number[] = [];
          const waitMs: number[] = [];
          const base = { setup, draft: feed.draft, realPicks: feed.picks, tradedPicks: feed.tradedPicks, pool, leagueIds, myTeam: TEAM, opponents, profiles: setup.profiles, seed: `${d.draft_id}|1` };
          let run = playRehearsal({ ...base, mine });
          for (let guard = 0; guard < 40 && !run.done; guard++) {
            const s = run.state;
            const clock = s.onClock!;
            const rounds = s.board.length / Math.max(1, s.bySlot.length);
            const profiles = s.inLeague ? setup.profiles : {};
            const key = `${d.draft_id}|${clock.overall}`;
            let t = performance.now();
            // What the page computes while you wait for your turn.
            availabilityAtNextPick({ available: s.available, rosters: s.rosters, picks: s.remaining, userTeam: TEAM, profiles, rounds, rollouts: 200, seed: key });
            waitMs.push(performance.now() - t);
            t = performance.now();
            const rec = recommendPick({ available: s.available, rosters: s.rosters, picks: s.remaining, userTeam: TEAM, profiles, slots: setup.slots, rounds, replacement: setup.replacement, rollouts: 30, seed: key });
            coachMs.push(performance.now() - t);
            const top = rec.results[0]?.player;
            if (!top) throw new Error(`No recommendation at pick ${clock.overall}`);
            mine[clock.overall] = { playerId: top.id, coachTopId: top.id, coachTopName: top.name, seconds: 0, timedOut: false };
            run = playRehearsal({ ...base, mine });
          }
          const realState = buildLiveState({ setup, draft: feed.draft, picks: feed.picks, tradedPicks: feed.tradedPicks, pool, leagueIds, userTeam: TEAM });
          const report = rehearsalReport({ run, realState, myTeam: TEAM, mine, slots: setup.slots, replacement: setup.replacement, season: setup.season, seed: d.draft_id });
          const avg = (a: number[]) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : 0);
          Object.assign(row, {
            picks: run.picks.filter((p) => !p.is_keeper).length,
            myPicks: Object.keys(mine).length,
            changed: run.changed.length,
            done: run.done && run.state.remaining.length === 0,
            coachMsAvg: Math.round(avg(coachMs)),
            coachMsMax: Math.round(Math.max(0, ...coachMs)),
            waitMsAvg: Math.round(avg(waitMs)),
            myScore: Math.round(report.myScore * 10) / 10,
            realScore: report.realScore == null ? null : Math.round(report.realScore * 10) / 10,
            myTitlePct: report.myTitlePct == null ? null : Math.round(report.myTitlePct * 10) / 10,
            realTitlePct: report.realTitlePct == null ? null : Math.round(report.realTitlePct * 10) / 10,
          });
        } catch (e: any) {
          row.error = e?.message ?? String(e);
        }
        rows.push(row);
        console.log(JSON.stringify(row));
      }
    }
  }

  mkdirSync("rehearsal-out", { recursive: true });
  writeFileSync("rehearsal-out/report.json", JSON.stringify(rows, null, 2));
  const md = [
    "# Draft-night dress rehearsal, end to end",
    "",
    `Team: roster ${TEAM}. The live draft coach made every one of this team's picks; the other teams made their real picks ("real") or drafted by their habits ("habits").`,
    "Values are today's, so the score columns show the flow works, not that the coach would have won those drafts.",
    "",
    "| Season | Others | Picks played | Your picks | Changed picks | Finished | Coach ms (avg / max) | Wait screen ms | Coach roster pts/wk | Real roster pts/wk | Coach title % | Real title % |",
    "|---|---|---|---|---|---|---|---|---|---|---|---|",
    ...rows.map(
      (r) =>
        `| ${r.season} | ${r.opponents} | ${r.picks} | ${r.myPicks} | ${r.changed} | ${r.error ? `error: ${r.error}` : r.done ? "yes" : "no"} | ${r.coachMsAvg} / ${r.coachMsMax} | ${r.waitMsAvg} | ${r.myScore} | ${r.realScore ?? "-"} | ${r.myTitlePct ?? "-"} | ${r.realTitlePct ?? "-"} |`
    ),
  ].join("\n");
  writeFileSync("rehearsal-out/report.md", md + "\n");
  console.log(md);
  if (rows.some((r) => r.error || !r.done)) process.exit(1);
  if (!rows.length) {
    console.error("No finished drafts found.");
    process.exit(1);
  }
}

main();
