import { describe, expect, it } from "vitest";
import { buildInjuryReport, describeInjury, injuryForTool, parseNflverseInjuries, withLiveStatus } from "@/lib/injuries";

const CSV = `season,season_type,game_type,team,week,gsis_id,position,full_name,first_name,last_name,report_primary_injury,report_secondary_injury,report_status,practice_primary_injury,practice_secondary_injury,practice_status
2026,REG,REG,LA,12,00-1,WR,Puka Nacua,Puka,Nacua,Ankle,,Questionable,Ankle,,Limited Participation in Practice
2026,REG,REG,LA,13,00-1,WR,Puka Nacua,Puka,Nacua,,,,Ankle,,Full Participation in Practice
2026,REG,REG,DET,13,00-2,RB,Jahmyr Gibbs,Jahmyr,Gibbs,Hamstring,,Out,Hamstring,,Did Not Participate In Practice
2026,REG,REG,DET,12,00-3,WR,Old Report,Old,Report,Knee,,Out,Knee,,Did Not Participate In Practice
2026,REG,REG,DET,13,00-4,LB,Not Fantasy,Not,Fantasy,Knee,,Out,Knee,,Did Not Participate In Practice
2026,REG,REG,KC,13,00-5,QB,Rest Day,Rest,Day,,,,"Not injury related - resting player",,Did Not Participate In Practice`;

describe("injury report", () => {
  const practice = parseNflverseInjuries(CSV);

  it("keeps each fantasy player's latest week only, with Sleeper team codes", () => {
    expect(practice.get("puka nacua|LAR")).toEqual({ week: 13, level: "FP", injury: "Ankle", gameStatus: null });
    expect(practice.get("jahmyr gibbs|DET")).toMatchObject({ week: 13, level: "DNP", gameStatus: "Out" });
    expect(practice.has("old report|DET")).toBe(false); // not on the latest week's report
    expect(practice.has("not fantasy|DET")).toBe(false);
    expect(practice.get("rest day|KC")).toMatchObject({ level: "DNP", injury: null });
  });

  it("joins Sleeper's status with the practice report", () => {
    const report = buildInjuryReport(
      {
        "1": { full_name: "Puka Nacua", position: "WR", team: "LAR", injury_status: null },
        "2": { full_name: "Jahmyr Gibbs", position: "RB", team: "DET", injury_status: "Out", injury_body_part: "Hamstring" },
        "3": { full_name: "Healthy Guy", position: "WR", team: "DET", injury_status: null },
      },
      practice
    );
    expect(report.has("3")).toBe(false);
    expect(report.get("1")?.practice?.level).toBe("FP"); // full practice but an injury listed: still worth a tag
    expect(describeInjury(report.get("2"))).toBe("Out (hamstring). Not playing this week. Week 13 NFL practice report: did not practice, listed Out.");
  });

  it("lets this week's live status win and drops stale details", () => {
    const old = { status: "Questionable", bodyPart: "Knee", notes: null, practice: null };
    expect(withLiveStatus(old, null)).toBeNull();
    expect(withLiveStatus(old, "Out")?.status).toBe("Out");
    expect(withLiveStatus(undefined, "Doubtful")).toEqual({ status: "Doubtful", bodyPart: null, notes: null, practice: null });
    expect(withLiveStatus(old, undefined)).toBe(old);
    expect(injuryForTool(null)).toBeNull();
    expect(injuryForTool(old)?.summary).toContain("Questionable");
  });
});
