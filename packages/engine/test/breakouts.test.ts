import { describe, expect, it } from "vitest";
import { breakoutShortlist, classifyBreakout, type BreakoutCandidate } from "../src";

const c = (o: Partial<BreakoutCandidate>): BreakoutCandidate => ({
  id: "x", name: "X", position: "WR", team: "AAA", positionAdp: 20, adp: 50, yearsExp: 1, depthOrder: 1, nflRound: 1, newTeam: false, gamesLastSeason: 16, ...o,
});

describe("classifyBreakout", () => {
  it("puts a young 1st-round starter in the top tier", () => {
    const r = classifyBreakout(c({}));
    expect(r.tier).toBe("young-starter-1st");
    expect(r.hitRate).toBeCloseTo(0.28);
    expect(r.good).toEqual(["depth-chart starter", "year 2", "NFL 1st-round pick"]);
  });
  it("flags a young backup and a veteran on a new team", () => {
    expect(classifyBreakout(c({ depthOrder: 2 })).tier).toBe("other");
    expect(classifyBreakout(c({ depthOrder: 2 })).hitRate).toBeCloseTo(0.08);
    const vet = classifyBreakout(c({ yearsExp: 6, newTeam: true, nflRound: 3 }));
    expect(vet.tier).toBe("other");
    expect(vet.flags).toContain("new team");
  });
  it("keeps a healthy veteran starter in the starter tier", () => {
    expect(classifyBreakout(c({ yearsExp: 5, nflRound: 4 })).tier).toBe("starter");
    expect(classifyBreakout(c({ yearsExp: 5, gamesLastSeason: 7 })).tier).toBe("other");
  });
});

describe("breakoutShortlist", () => {
  it("keeps only the breakout range and sorts by tier then ADP", () => {
    const list = breakoutShortlist([
      c({ id: "top", positionAdp: 5 }),
      c({ id: "te-deep", position: "TE", positionAdp: 30 }),
      c({ id: "vet", yearsExp: 5, nflRound: 4, adp: 40 }),
      c({ id: "young1", adp: 90 }),
      c({ id: "young2", adp: 60 }),
    ]);
    expect(list.map((r) => r.id)).toEqual(["young2", "young1", "vet"]);
  });
});
