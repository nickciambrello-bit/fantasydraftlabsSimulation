import { describe, expect, it } from "vitest";
import { FINISH_CAP, lineupFromRosterPositions, reviewDraft, type ReviewPick, type ReviewPlayer } from "../src";

const lineup = lineupFromRosterPositions(["QB", "RB", "RB", "WR", "WR", "WR", "TE", "FLEX", "K", "DEF", "BN", "BN"]);

function league() {
  // 2 teams; 6 RBs and 6 WRs with falling points.
  const players: Record<string, ReviewPlayer> = {};
  const adp: Record<string, number> = {};
  for (let i = 0; i < 30; i++) {
    players[`rb${i}`] = { position: "RB", points: 200 - i * 10, games: 16 };
    players[`wr${i}`] = { position: "WR", points: 195 - i * 10, games: 16 };
    adp[`rb${i}`] = i * 2 + 1;
    adp[`wr${i}`] = i * 2 + 2;
  }
  return { players, adp };
}
const pick = (id: string, pickNo: number, extra: Partial<ReviewPick> = {}): ReviewPick => ({
  playerId: id, name: id, position: id.startsWith("rb") ? "RB" : "WR", pickNo, round: Math.ceil(pickNo / 2), keeper: false, team: "A", ...extra,
});

describe("lineupFromRosterPositions", () => {
  it("counts starters and treats super flex as a QB slot", () => {
    expect(lineup).toEqual({ QB: 1, RB: 2, WR: 3, TE: 1, FLEX: 1, K: 1, DEF: 1 });
    expect(lineupFromRosterPositions(["QB", "SUPER_FLEX", "REC_FLEX"]).QB).toBe(2);
    expect(lineupFromRosterPositions(["QB", "SUPER_FLEX", "REC_FLEX"]).FLEX).toBe(1);
  });
});

describe("reviewDraft", () => {
  it("finds a steal, a bust with its missed games, and leaves the rest in line", () => {
    const { players, adp } = league();
    players.rb20 = { position: "RB", points: 260, games: 16 }; // ADP 41st, finished first
    players.wr0 = { position: "WR", points: 20, games: 3 }; // ADP 2nd, hurt
    const r = reviewDraft({ picks: [pick("rb20", 30), pick("wr0", 2), pick("rb1", 3)], adp, players, teams: 2, lineup, weeks: 17 });
    expect(r.steals.map((x) => x.playerId)).toEqual(["rb20"]);
    expect(r.steals[0].finishRank).toBe(1);
    expect(r.steals[0].spots).toBe(40);
    expect(r.busts.map((x) => x.playerId)).toEqual(["wr0"]);
    expect(r.busts[0].missedGames).toBe(13);
    expect(r.busts[0].notes).toContain("missed 13 games");
    expect(r.bustsHurtShare).toBe(1);
    expect(r.inLine).toBe(1);
  });
  it("caps finishes outside the top 250 and skips picks with no ADP", () => {
    const { players, adp } = league();
    for (let i = 0; i < 300; i++) players[`x${i}`] = { position: "WR", points: 150, games: 16 };
    players.rb0 = { position: "RB", points: 0, games: 0 };
    players.nobody = { position: "RB", points: 0, games: 0 };
    const r = reviewDraft({ picks: [pick("rb0", 1), pick("nobody", 2)], adp, players, teams: 2, lineup, weeks: 17 });
    expect(r.busts).toHaveLength(1);
    expect(r.busts[0].finishRank).toBe(FINISH_CAP);
    expect(r.busts[0].spots).toBe(1 - FINISH_CAP);
  });
  it("lists the best undrafted players", () => {
    const { players, adp } = league();
    players.waiver = { position: "WR", points: 300, games: 16 };
    const r = reviewDraft({ picks: [pick("rb0", 1)], adp, players, teams: 2, lineup, weeks: 17 });
    expect(r.undrafted[0]).toMatchObject({ playerId: "waiver", finishRank: 1 });
  });
});
