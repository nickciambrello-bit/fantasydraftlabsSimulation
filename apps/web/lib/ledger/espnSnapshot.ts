// ESPN's numbers for the daily projection snapshot (lib/ledger/projectionSnapshot.ts).
//
// Why: to say honestly "our numbers beat ESPN's" we need ESPN's projections and
// default draft ranks exactly as they were on the day, before drafts and kickoffs.
// ESPN overwrites its preseason numbers during the season (2023's and this
// season's preseason projections are already gone), so we save them daily.
// Stored for our own grading only (private table) and never shown publicly.
//
// Source: ESPN's public fantasy feed (no sign-in). Half-PPR is computed from the
// raw stat line, the same rules as research/benchmark/fetch_espn.py.

const URL = (season: number) =>
  `https://lm-api-reads.fantasy.espn.com/apis/v3/games/ffl/seasons/${season}/segments/0/leaguedefaults/3?view=kona_player_info`;
const FILTER = JSON.stringify({
  players: { limit: 5000, filterSlotIds: { value: [0, 2, 4, 6] }, sortPercOwned: { sortPriority: 1, sortAsc: false } },
});
const POS: Record<number, string> = { 1: "QB", 2: "RB", 3: "WR", 4: "TE" };
// ESPN stat ids
const S = { passYd: "3", passTd: "4", int: "20", rushYd: "24", rushTd: "25", recYd: "42", recTd: "43", rec: "53", fumLost: "72" };

type RawStat = { seasonId: number; scoringPeriodId: number; statSourceId: number; statSplitTypeId: number; stats?: Record<string, number | undefined> };
type RawPlayer = {
  player?: {
    id: number;
    fullName?: string;
    defaultPositionId?: number;
    stats?: RawStat[];
    draftRanksByRankType?: Record<string, { rank?: number }>;
    ownership?: { averageDraftPosition?: number };
  };
};

export type EspnPlayer = {
  espnId: string;
  name: string;
  position: string;
  /** Season-long projection as [standard points, receptions, passing TDs] (the engine's three-part line). */
  season: [number, number, number] | null;
  /** Projection for each week, same three-part line. */
  weeks: Map<number, [number, number, number]>;
  rankPpr: number | null;
  rankStd: number | null;
  adp: number | null;
};

const r2 = (x: number) => Math.round(x * 100) / 100;

/** [standard points, receptions, passing TDs] from an ESPN stat line (4-pt pass TD, -2 INT / fumble lost). */
export function espnLine(st: Record<string, number | undefined> = {}): [number, number, number] {
  const g = (k: string) => Number(st[k] ?? 0) || 0;
  const std =
    0.04 * g(S.passYd) + 4 * g(S.passTd) - 2 * g(S.int) + 0.1 * g(S.rushYd) + 6 * g(S.rushTd) + 0.1 * g(S.recYd) + 6 * g(S.recTd) - 2 * g(S.fumLost);
  return [r2(std), r2(g(S.rec)), r2(g(S.passTd))];
}

/** Parses ESPN's player feed for one season into projections and draft ranks (QB/RB/WR/TE only). */
export function parseEspnPlayers(json: { players?: RawPlayer[] }, season: number): EspnPlayer[] {
  const out: EspnPlayer[] = [];
  for (const row of json.players ?? []) {
    const p = row.player;
    const position = p && POS[p.defaultPositionId ?? 0];
    if (!p || !position) continue;
    let seasonLine: [number, number, number] | null = null;
    const weeks = new Map<number, [number, number, number]>();
    for (const s of p.stats ?? []) {
      if (s.seasonId !== season || s.statSourceId !== 1 || !s.stats || !Object.keys(s.stats).length) continue;
      if (s.statSplitTypeId === 0) seasonLine = espnLine(s.stats);
      else if (s.statSplitTypeId === 1 && s.scoringPeriodId > 0) weeks.set(s.scoringPeriodId, espnLine(s.stats));
    }
    const rank = (k: string) => {
      const v = p.draftRanksByRankType?.[k]?.rank;
      return typeof v === "number" && v > 0 ? v : null;
    };
    const adp = p.ownership?.averageDraftPosition;
    out.push({
      espnId: String(p.id),
      name: p.fullName ?? String(p.id),
      position,
      season: seasonLine && seasonLine[0] + seasonLine[1] > 0 ? seasonLine : null,
      weeks,
      rankPpr: rank("PPR"),
      rankStd: rank("STANDARD"),
      adp: typeof adp === "number" && adp > 0 ? r2(adp) : null,
    });
  }
  return out;
}

export async function fetchEspnPlayers(season: number): Promise<EspnPlayer[]> {
  const res = await fetch(URL(season), { headers: { "X-Fantasy-Filter": FILTER }, cache: "no-store" });
  if (!res.ok) throw new Error(`ESPN's player feed answered ${res.status}.`);
  return parseEspnPlayers(await res.json(), season);
}
