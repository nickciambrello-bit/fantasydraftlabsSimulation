// Turns a stored weekly stat line into fantasy points for a league's scoring.
// Lines are stored in standard scoring (4-pt passing TD, no PPR) plus the
// receptions and passing TDs needed to re-score them, so one dataset serves
// standard, half-PPR, full PPR, TE premium and 6-pt passing TD leagues.

/** [standard points, receptions, passing TDs] for one player-week. */
export type StatLine = readonly [number, number, number];

export type ScoringSettings = {
  /** Points per reception. */
  rec: number;
  /** Extra points per TE reception (TE premium). */
  teRecBonus: number;
  /** Points per passing TD. */
  passTd: number;
};

export const SCORING_PRESETS: Record<"standard" | "half" | "ppr", ScoringSettings> = {
  standard: { rec: 0, teRecBonus: 0, passTd: 4 },
  half: { rec: 0.5, teRecBonus: 0, passTd: 4 },
  ppr: { rec: 1, teRecBonus: 0, passTd: 4 },
};

export function scoreLine(line: StatLine, position: string, scoring: ScoringSettings): number {
  const [base, receptions, passTds] = line;
  const perRec = scoring.rec + (position === "TE" ? scoring.teRecBonus : 0);
  return base + receptions * perRec + passTds * (scoring.passTd - 4);
}

/** Reads the fields we model from a Sleeper league's scoring_settings. */
export function scoringFromSleeper(settings: Record<string, number> | null | undefined): ScoringSettings {
  return {
    rec: settings?.rec ?? 0,
    teRecBonus: settings?.bonus_rec_te ?? 0,
    passTd: settings?.pass_td ?? 4,
  };
}
