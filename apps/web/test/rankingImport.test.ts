import { describe, expect, it } from "vitest";
import Papa from "papaparse";
import { applyMapping, detectMapping, parsePastedTable, parsePlainList, splitCombinedName, type RawRow } from "@/lib/rankingImport";

const csv = (text: string) => {
  const p = Papa.parse<RawRow>(text.trim(), { header: true, skipEmptyLines: true });
  return { headers: p.meta.fields ?? [], rows: p.data };
};

describe("ranking import", () => {
  it("reads a FantasyPros cheat sheet CSV with no column mapping", () => {
    const { headers, rows } = csv(`"RK",TIERS,"PLAYER NAME",TEAM,"POS","BYE WEEK","SOS SEASON","ECR VS. ADP"
"1",1,"Ja'Marr Chase",CIN,"WR1","10","3 out of 5 stars","0"
"2",1,"Bijan Robinson",ATL,"RB1","5","2 out of 5 stars","0"
"3",1,"Kenneth Walker III",SEA,"RB2","8","3 out of 5 stars","+2"
"150",12,"Philadelphia Eagles",PHI,"DST1","9","",""`);
    const { mapping, source } = detectMapping(headers, rows);
    expect(source).toBe("FantasyPros");
    expect(mapping).toMatchObject({ nameCol: "PLAYER NAME", positionCol: "POS", positionCombined: true, teamCol: "TEAM", byeCol: "BYE WEEK", rankCol: "RK" });
    const out = applyMapping(rows, mapping);
    expect(out[0]).toMatchObject({ rank: 1, playerNameClean: "Ja'Marr Chase", position: "WR", team: "CIN", byeWeek: 10 });
    expect(out[3]).toMatchObject({ rank: 150, position: "DEF", team: "PHI" });
  });

  it("reads the older FantasyPros layout where 'Overall' is the player column", () => {
    const { headers, rows } = csv(`Rank,Tier,Overall,Team,Pos,Bye,Best,Worst,Avg,Std Dev,ADP,vs. ADP
1,1,Christian McCaffrey,SF,RB1,9,1,3,1.2,0.4,1.0,0
2,1,CeeDee Lamb,DAL,WR1,7,1,5,2.3,0.9,2.0,0`);
    const { mapping } = detectMapping(headers, rows);
    expect(mapping.nameCol).toBe("Overall");
    expect(mapping.rankCol).toBe("Rank");
    expect(mapping.adpCol).toBe("ADP");
    expect(applyMapping(rows, mapping)[1]).toMatchObject({ playerNameClean: "CeeDee Lamb", position: "WR", adp: 2 });
  });

  it("reads a FantasyPros ADP export (AVG column)", () => {
    const { headers, rows } = csv(`Rank,Player,Team,Bye,POS,ESPN,Sleeper,CBS,NFL,RTSports,FFC,AVG
1,Ja'Marr Chase,CIN,10,WR1,1,1,1,2,1,1,1.2
2,Jahmyr Gibbs,DET,8,RB1,2,3,2,1,3,2,2.2`);
    const { mapping, source } = detectMapping(headers, rows);
    expect(source).toBe("FantasyPros");
    expect(mapping.adpCol).toBe("AVG");
    expect(applyMapping(rows, mapping)[1].adp).toBeCloseTo(2.2);
  });

  it("splits combined name columns", () => {
    expect(splitCombinedName("Jahmyr Gibbs   DET (8)")).toEqual({ name: "Jahmyr Gibbs", team: "DET", position: null, byeWeek: 8 });
    expect(splitCombinedName("Christian McCaffrey (SF - RB)")).toEqual({ name: "Christian McCaffrey", team: "SF", position: "RB", byeWeek: null });
    expect(splitCombinedName("Puka Nacua LA WR")).toMatchObject({ name: "Puka Nacua", team: "LAR", position: "WR" });
  });

  it("reads a table pasted from a rankings web page (tab-separated)", () => {
    const text = "Rank\tPlayer\tTeam\tPos\tBye\n1\tJa'Marr Chase\tCIN\tWR\t10\n2\tBijan Robinson\tATL\tRB\t5\n";
    const t = parsePastedTable(text)!;
    expect(t.headers).toEqual(["Rank", "Player", "Team", "Pos", "Bye"]);
    const { mapping } = detectMapping(t.headers, t.rows);
    expect(applyMapping(t.rows, mapping).map((r) => r.playerNameClean)).toEqual(["Ja'Marr Chase", "Bijan Robinson"]);
  });

  it("reads a plain numbered list in order", () => {
    const text = `1. Ja'Marr Chase, WR, CIN
2) Bijan Robinson (ATL - RB)
Jahmyr Gibbs  DET  RB
Jacksonville Jaguars DST`;
    expect(parsePastedTable(text)).toBeNull();
    const out = parsePlainList(text);
    expect(out.map((r) => [r.rank, r.playerNameClean, r.position, r.team])).toEqual([
      [1, "Ja'Marr Chase", "WR", "CIN"],
      [2, "Bijan Robinson", "RB", "ATL"],
      [3, "Jahmyr Gibbs", "RB", "DET"],
      [4, "Jacksonville Jaguars", "DEF", "JAX"],
    ]);
  });
});
