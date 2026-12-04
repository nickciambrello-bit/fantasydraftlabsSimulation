import { describe, expect, it } from "vitest";
import type { RoomPlayer } from "@fantasy-labs/engine";
import { annotateBoard, applyPriceFixes } from "@/lib/draftSetup";

const mk = (id: string, pos: string, weekly: number): RoomPlayer => ({ id, sleeper_player_id: id, name: id, position: pos, team: "AAA", weekly, value: 0, rank: 0 });

describe("draft board price fix", () => {
  it("trims a short-season veteran 9% and re-sorts the board", () => {
    const players = [mk("a", "WR", 15), mk("b", "WR", 14.5), mk("c", "WR", 10)];
    const out = applyPriceFixes(players, { a: { missed_last_season: true } }, (p) => p.weekly);
    expect(out.map((p) => p.id)).toEqual(["b", "a", "c"]);
    expect(out.find((p) => p.id === "a")!.weekly).toBeCloseTo(13.7, 1);
  });
  it("only trims rookies past pick 84", () => {
    const players = Array.from({ length: 100 }, (_, i) => mk(`p${i}`, "RB", 20 - i * 0.1));
    applyPriceFixes(players, { p5: { rookie: true }, p95: { rookie: true } }, (p) => p.weekly);
    expect(players.find((p) => p.id === "p5")!.weekly).toBeCloseTo(19.5, 1);
    expect(players.find((p) => p.id === "p95")!.weekly).toBeCloseTo(10.5 * 0.975, 1);
  });
  it("adds tiers and the short-season flag without changing order", () => {
    const players = [mk("a", "WR", 15), mk("b", "WR", 14.5)];
    annotateBoard(players, 2099, { b: { missed_last_season: true } });
    expect(players.map((p) => p.id)).toEqual(["a", "b"]);
    expect(players[0].tier).toBe(1);
    expect(players[1].signals?.[0].key).toBe("short-season");
  });
});
