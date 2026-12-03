// Research data dump (no app code uses this): JandO's past drafts with each
// player's preseason projections, Sleeper ADP and the points he actually
// scored, all in the league's own scoring. Feeds the pre-draft dossier backtest.
//   pnpm --filter @fantasy-labs/web dump:history   (needs Sleeper; runs in GitHub Actions)
import { mkdirSync, writeFileSync } from "node:fs";
import { statPoints, projectedPoints } from "../lib/sleeperSeason";

const START = process.env.JANDO_2026 ?? "1366915864577708032";
const POS = ["QB", "RB", "WR", "TE", "K", "DEF"];
const q = POS.map((p) => `position[]=${p}`).join("&");
const get = async (u: string) => {
  for (let i = 0; i < 4; i++) {
    const r = await fetch(u);
    if (r.ok) return r.json();
    await new Promise((res) => setTimeout(res, 1000 * (i + 1)));
  }
  return null;
};

type P = { name: string; pos: string; team: string | null; age?: number | null; yrs?: number | null; proj: number; projW13: number; adp: Record<string, number>; wk: number[]; prevWk?: number[] };

async function seasonPlayers(season: number, scoring: Record<string, number>) {
  const out: Record<string, P> = {};
  const ensure = (id: string, row: any) =>
    (out[id] ??= {
      name: row.player?.position === "DEF" ? `${row.team ?? id} D/ST` : `${row.player?.first_name ?? ""} ${row.player?.last_name ?? ""}`.trim(),
      pos: row.player?.position ?? "",
      team: row.team ?? null,
      age: row.player?.age ?? null,
      yrs: row.player?.years_exp ?? null,
      proj: 0,
      projW13: 0,
      adp: {},
      wk: Array(18).fill(0),
    });
  const sp = (await get(`https://api.sleeper.com/projections/nfl/${season}?season_type=regular&${q}`)) ?? [];
  for (const r of sp) {
    if (!r.stats) continue;
    const p = ensure(r.player_id, r);
    p.proj = projectedPoints(r.stats, scoring, p.pos);
    for (const [k, v] of Object.entries(r.stats)) if (k.startsWith("adp")) p.adp[k] = v as number;
  }
  for (const w of [1, 2, 3]) {
    const rows = (await get(`https://api.sleeper.com/projections/nfl/${season}/${w}?season_type=regular&${q}`)) ?? [];
    for (const r of rows) if (r.stats) { const p = ensure(r.player_id, r); p.projW13 += projectedPoints(r.stats, scoring, p.pos) / 3; }
  }
  for (let w = 1; w <= 18; w++) {
    const rows = (await get(`https://api.sleeper.com/stats/nfl/${season}/${w}?season_type=regular&${q}`)) ?? [];
    for (const r of rows) if (r.stats && Object.keys(r.stats).length) { const p = ensure(r.player_id, r); p.wk[w - 1] = statPoints(r.stats, scoring, p.pos); }
  }
  for (const [id, p] of Object.entries(out)) if (!p.proj && !p.projW13 && p.wk.every((x) => !x)) delete out[id];
  return out;
}

async function main() {
  mkdirSync("backtest-out", { recursive: true });
  let id: string | null = START;
  const seasons: any[] = [];
  while (id && seasons.length < 8) {
    const league = await get(`https://api.sleeper.app/v1/league/${id}`);
    if (!league) break;
    const [rosters, users, drafts, traded] = await Promise.all([
      get(`https://api.sleeper.app/v1/league/${id}/rosters`),
      get(`https://api.sleeper.app/v1/league/${id}/users`),
      get(`https://api.sleeper.app/v1/league/${id}/drafts`),
      get(`https://api.sleeper.app/v1/league/${id}/traded_picks`),
    ]);
    const draft = drafts?.[0];
    const picks = draft ? await get(`https://api.sleeper.app/v1/draft/${draft.draft_id}/picks`) : [];
    const season = Number(league.season);
    const scoring = league.scoring_settings ?? {};
    console.log("season", season, "picks", picks?.length);
    const players = await seasonPlayers(season, scoring);
    const prev = await seasonPlayers(season - 1, scoring).catch(() => ({} as Record<string, P>));
    for (const [pid, p] of Object.entries(players)) if (prev[pid]) p.prevWk = prev[pid].wk;
    seasons.push({
      season,
      league_id: id,
      total_rosters: league.total_rosters,
      roster_positions: league.roster_positions,
      scoring_settings: scoring,
      settings: league.settings,
      draft: draft ? { draft_id: draft.draft_id, type: draft.type, settings: draft.settings, draft_order: draft.draft_order, slot_to_roster_id: draft.slot_to_roster_id } : null,
      rosters: (rosters ?? []).map((r: any) => ({ roster_id: r.roster_id, owner_id: r.owner_id, settings: r.settings, players: r.players })),
      users: (users ?? []).map((u: any) => ({ user_id: u.user_id, display_name: u.display_name, team_name: u.metadata?.team_name ?? null })),
      traded_picks: traded,
      picks: (picks ?? []).map((p: any) => ({ pick_no: p.pick_no, round: p.round, draft_slot: p.draft_slot, roster_id: p.roster_id, picked_by: p.picked_by, player_id: p.player_id, is_keeper: p.is_keeper, pos: p.metadata?.position, name: `${p.metadata?.first_name ?? ""} ${p.metadata?.last_name ?? ""}`.trim(), years_exp: p.metadata?.years_exp })),
      players,
    });
    id = league.previous_league_id && league.previous_league_id !== "0" ? league.previous_league_id : null;
  }
  writeFileSync("backtest-out/jando-history.json", JSON.stringify(seasons));
  console.log("wrote", seasons.length, "seasons");
}
main().catch((e) => { console.error(e); process.exit(1); });
