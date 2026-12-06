// Weekly player write-ups for the player pop-up (components/player-card.tsx).
//
//   pnpm --filter @fantasy-labs/web player-notes            (runs in GitHub Actions every Wednesday)
//   pnpm --filter @fantasy-labs/web player-notes --dry-run --sample 5
//
// For every QB/RB/WR/TE with a real projection this week, builds the same facts
// the card shows (role and snap share, usage trend, matchup, range, injury and
// practice report, depth chart, our-model-vs-Sleeper gap) and asks Claude for a
// two-to-three sentence note written only from those facts. No news feed and no
// licensed text goes in. Results go to data/player-writeups.json; the card uses
// a note only for the week it was written for, and falls back to the automatic
// summary (lib/playerCard.ts autoWriteup) otherwise.
//
// Env: ANTHROPIC_API_KEY (without it the script stops and changes nothing).
// Uses the Message Batches API (half price; a batch of ~300 short notes
// usually finishes in a few minutes).

import { readFileSync, writeFileSync } from "node:fs";
import Anthropic from "@anthropic-ai/sdk";
import { fetchInjuryReport } from "../lib/players";
import { autoWriteup, type WriteupFacts } from "../lib/playerCard";
import { loadPlayerCard, weekProjectionsCached } from "../lib/playerCardServer";
import { currentWeek, fetchNflState, projectedPoints } from "../lib/sleeperSeason";

const OUT = new URL("../data/player-writeups.json", import.meta.url);
const MODEL = "claude-opus-5-5";
const MIN_PROJECTION = 5; // half-PPR points: skip deep bench players nobody will tap
const args = process.argv.slice(2);
const DRY = args.includes("--dry-run");
const SAMPLE = Number(args[args.indexOf("--sample") + 1]) || 0;

// Plain half-PPR, so the facts don't depend on any one league's settings.
const HALF_PPR: Record<string, number> = {
  pass_yd: 0.04, pass_td: 4, pass_int: -1, pass_2pt: 2,
  rush_yd: 0.1, rush_td: 6, rush_2pt: 2,
  rec: 0.5, rec_yd: 0.1, rec_td: 6, rec_2pt: 2,
  fum_lost: -2,
};

const SYSTEM = `You write the short weekly note on a player's card in a fantasy football app for home leagues.

Write only from the facts you're given. Never add news, quotes, coaching comments, injuries, trades or stats that aren't in the facts, and don't guess at reasons the facts don't give.

Write two or three sentences, under 70 words, in plain conversational English a casual fan would follow. No hype, no emojis, no markdown, no headings. Cover what matters most this week: his role and trend (snap share, usage, recent form vs his season), the matchup, and any health or depth-chart news. Don't quote fantasy point totals or projection numbers: readers play in different scoring systems and the card shows those numbers next to your note. Percentages, snap shares, targets, carries and pass attempts are fine. If the facts are thin (few or no games), keep it to one or two sentences.

Field notes: snap and usage values are per game; oppVsPos is how many more (+) or fewer (-) fantasy points his opponent allows to his position than average, as a fraction; teamTotal is his team's Vegas implied points; modelGap is our own model minus Sleeper's projection when they differ by 2+ points; depthOrder 1 is the starter.`;

function factsForPrompt(f: WriteupFacts) {
  // Drop empty fields so the model only sees what we know.
  return Object.fromEntries(Object.entries(f).filter(([, v]) => v !== null && v !== undefined));
}

async function main() {
  const state = await fetchNflState();
  const season = Number(state.season);
  const week = currentWeek(state);
  const [projections, injuryReport] = await Promise.all([weekProjectionsCached(season, week), fetchInjuryReport(season)]);
  let ids = [...projections.values()]
    .filter((p) => ["QB", "RB", "WR", "TE"].includes(p.position))
    .map((p) => ({ id: p.playerId, pts: projectedPoints(p.stats, HALF_PPR, p.position, p.ours, p.espnStats) }))
    .filter((p) => p.pts >= MIN_PROJECTION)
    .sort((a, b) => b.pts - a.pts)
    .map((p) => p.id);
  if (SAMPLE) ids = ids.slice(0, SAMPLE);
  console.log(`Season ${season}, week ${week}: ${ids.length} players`);

  const facts = new Map<string, WriteupFacts>();
  for (let i = 0; i < ids.length; i += 8) {
    const chunk = await Promise.all(
      ids.slice(i, i + 8).map((id) => loadPlayerCard({ id, season, week, scoring: HALF_PPR, projections, injuryReport }).catch(() => null))
    );
    chunk.forEach((r, k) => r && facts.set(ids[i + k], r.facts));
  }
  console.log(`Facts for ${facts.size} players`);

  if (DRY) {
    for (const [id, f] of [...facts].slice(0, 5)) {
      console.log(`\n${id} ${f.name}\nfacts: ${JSON.stringify(factsForPrompt(f))}\nauto: ${autoWriteup(f)}`);
    }
    return;
  }
  if (!process.env.ANTHROPIC_API_KEY) {
    console.log("No ANTHROPIC_API_KEY: skipping (the card keeps using the automatic summary).");
    return;
  }

  const client = new Anthropic();
  const batch = await client.messages.batches.create({
    requests: [...facts].map(([id, f]) => ({
      custom_id: id,
      params: {
        model: MODEL,
        max_tokens: 4000,
        output_config: { effort: "low" },
        system: [{ type: "text", text: SYSTEM, cache_control: { type: "ephemeral" } }],
        messages: [{ role: "user", content: `Week ${week} facts for ${f.name}:\n${JSON.stringify(factsForPrompt(f))}` }],
      },
    })),
  });
  console.log(`Batch ${batch.id} submitted`);
  const started = Date.now();
  let status = batch;
  while (status.processing_status !== "ended") {
    if (Date.now() - started > 50 * 60e3) {
      await client.messages.batches.cancel(batch.id);
      throw new Error("Batch took over 50 minutes; cancelled. The card keeps last week's fallback.");
    }
    await new Promise((r) => setTimeout(r, 30_000));
    status = await client.messages.batches.retrieve(batch.id);
    console.log(`  ${status.processing_status}: ${status.request_counts.succeeded} done, ${status.request_counts.processing} left`);
  }

  const players: Record<string, string> = {};
  let failed = 0;
  for await (const r of await client.messages.batches.results(batch.id)) {
    if (r.result.type !== "succeeded" || r.result.message.stop_reason !== "end_turn") {
      failed++;
      continue;
    }
    const text = r.result.message.content
      .flatMap((b) => (b.type === "text" ? [b.text] : []))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();
    if (text && text.length <= 700) players[r.custom_id] = text;
    else failed++;
  }
  console.log(`Wrote ${Object.keys(players).length} notes (${failed} skipped)`);
  if (!Object.keys(players).length) throw new Error("No notes came back.");

  const prev = JSON.parse(readFileSync(OUT, "utf8"));
  writeFileSync(
    OUT,
    JSON.stringify({ about: prev.about, season, week, generated_at: new Date().toISOString(), model: MODEL, players }, null, 1) + "\n"
  );
}

main().catch((e) => {
  console.error(e);
  process.exit(1);
});
