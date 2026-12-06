// Weekly player write-ups for the player pop-up (components/player-card.tsx).
//
// Written by Claude in a scheduled Claude Code task (Wednesdays, refreshed
// Saturdays): no API key and no licensed news text. Two steps:
//
//   pnpm --filter @fantasy-labs/web player-notes facts /tmp/player-facts.json
//     For every QB/RB/WR/TE projecting 6+ half-PPR points this week, writes the
//     same facts the card shows (role and snap share, usage trend, matchup,
//     range, injury / practice report, depth chart, our-model-vs-Sleeper gap)
//     plus the writing rules (WRITING_RULES below).
//
//   (Claude reads that file and writes /tmp/player-notes.json: { "<player id>": "note", ... })
//
//   pnpm --filter @fantasy-labs/web player-notes apply /tmp/player-facts.json /tmp/player-notes.json
//     Checks every note (known player, 1-4 sentences, under 600 characters, no
//     point totals) and writes data/player-writeups.json for that season and week.
//
// The scheduled task then pushes that file to the data branch the app reads
// (lib/playerCardServer.ts PLAYER_NOTES_URL), so notes go live without a deploy.
// In the Claude cloud sandbox add NODE_OPTIONS="--require ./scripts/sleeper-host-shim.cjs".

import { readFileSync, writeFileSync } from "node:fs";
import { fetchInjuryReport } from "../lib/players";
import { autoWriteup, checkNote, type WriteupFacts } from "../lib/playerCard";
import { loadPlayerCard, weekProjectionsCached } from "../lib/playerCardServer";
import { currentWeek, fetchNflState, projectedPoints } from "../lib/sleeperSeason";

const OUT = new URL("../data/player-writeups.json", import.meta.url);
const MIN_PROJECTION = 6; // half-PPR points: skip deep bench players nobody will tap

// Plain half-PPR, so the facts don't depend on any one league's settings.
const HALF_PPR: Record<string, number> = {
  pass_yd: 0.04, pass_td: 4, pass_int: -1, pass_2pt: 2,
  rush_yd: 0.1, rush_td: 6, rush_2pt: 2,
  rec: 0.5, rec_yd: 0.1, rec_td: 6, rec_2pt: 2,
  fum_lost: -2,
};

const WRITING_RULES = `Write the short weekly note on each player's card in a fantasy football app for home leagues. It should read like a sharp friend's take on the week, not a list of our numbers.
- Cover, in this order of importance: (1) health: injury status, practice report, recent missed games, and whether he's at risk of a limited role; (2) the matchup: how the opponent defends his position (oppVsPos), the Vegas game total and which side is favored (teamTotal vs oppTeamTotal) and what that game script means for his role (big favorites run more late; big underdogs throw more); (3) role and trend: snap share and usage now vs his season, teammates at his position who are hurt (teammatesHurt), where he sits on the depth chart.
- Start from the facts in this file. You may add news context you checked this week (practice reports, a teammate's injury, a role change, a coaching or quarterback change), but only from a reputable source you actually read, written fully in your own words: never copy or closely paraphrase a news blurb (licensed text such as Rotowire's or other paid feeds is off limits), and never invent quotes, injuries or reasons. If you aren't sure, leave it out.
- Two or three sentences, under 70 words, plain conversational English a casual fan would follow. No hype, no emojis, no markdown, no links.
- Don't quote fantasy point totals or projection numbers: readers play in different scoring systems and the card shows those numbers next to the note. Percentages, snap shares, targets, carries, pass attempts and Vegas totals are fine.
- If the facts are thin (few or no games), one or two sentences is fine.
- Fields: snap and usage values are per game; oppVsPos = how many more (+) or fewer (-) fantasy points his opponent allows to his position than average, as a fraction; teamTotal / oppTeamTotal = Vegas implied points for each team; missedRecently = weeks he missed among his team's last four games; modelGap = our model minus Sleeper's projection when they differ by 2+ points; depthOrder 1 = starter. "auto" is the plain summary the app shows without a note: write something better, don't copy it.`;

type FactsFile = { season: number; week: number; rules: string; players: { id: string; facts: Record<string, unknown>; auto: string }[] };

function compact(f: WriteupFacts) {
  return Object.fromEntries(Object.entries(f).filter(([, v]) => v !== null && v !== undefined && !(Array.isArray(v) && v.length === 0)));
}

async function facts(outPath: string) {
  const state = await fetchNflState();
  const season = Number(state.season);
  const week = currentWeek(state);
  const [projections, injuryReport] = await Promise.all([weekProjectionsCached(season, week), fetchInjuryReport(season)]);
  const ids = [...projections.values()]
    .filter((p) => ["QB", "RB", "WR", "TE"].includes(p.position))
    .map((p) => ({ id: p.playerId, pts: projectedPoints(p.stats, HALF_PPR, p.position, p.ours, p.espnStats) }))
    .filter((p) => p.pts >= MIN_PROJECTION)
    .sort((a, b) => b.pts - a.pts)
    .map((p) => p.id);
  const players: FactsFile["players"] = [];
  for (let i = 0; i < ids.length; i += 8) {
    const chunk = await Promise.all(
      ids.slice(i, i + 8).map((id) => loadPlayerCard({ id, season, week, scoring: HALF_PPR, projections, injuryReport, skipNotes: true }).catch(() => null))
    );
    chunk.forEach((r, k) => r && players.push({ id: ids[i + k], facts: compact(r.facts), auto: autoWriteup(r.facts) }));
  }
  const file: FactsFile = { season, week, rules: WRITING_RULES, players };
  writeFileSync(outPath, JSON.stringify(file, null, 1));
  console.log(`Season ${season}, week ${week}: facts for ${players.length} players -> ${outPath}`);
}

function apply(factsPath: string, notesPath: string) {
  const f: FactsFile = JSON.parse(readFileSync(factsPath, "utf8"));
  const notes: Record<string, string> = JSON.parse(readFileSync(notesPath, "utf8"));
  const known = new Set(f.players.map((p) => p.id));
  const players: Record<string, string> = {};
  const rejected: string[] = [];
  for (const [id, text] of Object.entries(notes)) {
    const problems = known.has(id) ? checkNote(String(text)) : ["not in the facts file"];
    if (problems.length) rejected.push(`${id}: ${problems.join(", ")}`);
    else players[id] = String(text).replace(/\s+/g, " ").trim();
  }
  if (rejected.length) console.log(`Rejected ${rejected.length} notes (fix and re-run, or leave them to the automatic summary):\n  ${rejected.join("\n  ")}`);
  if (!Object.keys(players).length) throw new Error("No usable notes.");
  const prev = JSON.parse(readFileSync(OUT, "utf8"));
  writeFileSync(
    OUT,
    JSON.stringify({ about: prev.about, season: f.season, week: f.week, generated_at: new Date().toISOString(), model: "Claude (scheduled task)", players }, null, 1) + "\n"
  );
  console.log(`Wrote ${Object.keys(players).length} of ${f.players.length} notes for week ${f.week} -> data/player-writeups.json`);
}

const [mode, a, b] = process.argv.slice(2);
if (mode === "facts" && a) await facts(a);
else if (mode === "apply" && a && b) apply(a, b);
else if (mode) {
  console.error("Usage: player-notes facts <out.json> | player-notes apply <facts.json> <notes.json>");
  process.exit(1);
}
