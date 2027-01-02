// Linked players: fantasy scores in the same NFL game move together.
//
// A QB's big day is usually his WR's and TE's big day too, and it's usually a
// bad day for the defense he played against. Measured from 5 seasons of real
// games (docs/backtests/linked-players.md): each game is scored as "how good a
// week was this for him" (where actual / projection fell, as a normal score),
// and data/player-links.json holds the correlation of those scores for every
// pair type, teammates ("same") and opponents in the same game ("opp").
//
// The sim uses them with a Gaussian copula: each player keeps exactly the same
// range of outcomes (floor, median, ceiling, average) as before, only which
// draws line up with which changes. Players in different NFL games stay
// independent.

import linkData from "../../data/player-links.json";

export type LinkTable = { same: Record<string, number>; opp: Record<string, number> };

const ORDER = ["QB", "RB", "WR", "TE", "K", "DEF"];

export const DEFAULT_LINKS: LinkTable = { same: linkData.same, opp: linkData.opp };

/** Key for a pair of positions, in a fixed order (QB, RB, WR, TE, K, DEF). */
export function pairKey(a: string, b: string): string {
  return ORDER.indexOf(a) <= ORDER.indexOf(b) ? `${a}-${b}` : `${b}-${a}`;
}

export type LinkedRef = { position: string; team?: string | null; opponent?: string | null };

/** Correlation between two players' weeks (0 when they aren't in the same NFL game). */
export function linkBetween(x: LinkedRef, y: LinkedRef, table: LinkTable = DEFAULT_LINKS): number {
  if (!x.team || !y.team) return 0;
  if (x.team === y.team) return table.same[pairKey(x.position, y.position)] ?? 0;
  if (x.opponent === y.team || y.opponent === x.team) return table.opp[pairKey(x.position, y.position)] ?? 0;
  return 0;
}

/** The game a player is in, the same key for both teams ("" if unknown). */
export function gameKey(p: LinkedRef): string {
  if (!p.team) return "";
  return p.opponent ? [p.team, p.opponent].sort().join("@") : p.team;
}

/**
 * Lower-triangular Cholesky factor of a correlation matrix. If the measured
 * pair correlations don't fit together for some odd group, they are shrunk
 * toward zero until they do.
 */
export function choleskyCorrelation(m: number[][]): number[][] {
  let shrink = 1;
  for (let attempt = 0; attempt < 30; attempt++) {
    const n = m.length;
    const L = Array.from({ length: n }, () => new Array<number>(n).fill(0));
    let ok = true;
    for (let i = 0; i < n && ok; i++) {
      for (let j = 0; j <= i; j++) {
        let s = i === j ? 1 : m[i][j] * shrink;
        for (let k = 0; k < j; k++) s -= L[i][k] * L[j][k];
        if (i === j) {
          if (s <= 1e-6) { ok = false; break; }
          L[i][i] = Math.sqrt(s);
        } else L[i][j] = s / L[j][j];
      }
    }
    if (ok) return L;
    shrink *= 0.85;
  }
  return m.map((row, i) => row.map((_, j) => (i === j ? 1 : 0)));
}

/** Standard normal CDF. */
export function normalCdf(z: number): number {
  // Abramowitz-Stegun 7.1.26 on erf, |error| < 1.5e-7.
  const x = Math.abs(z) / Math.SQRT2;
  const t = 1 / (1 + 0.3275911 * x);
  const erf = 1 - ((((1.061405429 * t - 1.453152027) * t + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x);
  return z >= 0 ? 0.5 * (1 + erf) : 0.5 * (1 - erf);
}

/** Inverse standard normal CDF (Acklam), |relative error| < 1.2e-9. */
export function normalInv(p: number): number {
  const q0 = Math.min(1 - 1e-12, Math.max(1e-12, p));
  const a = [-3.969683028665376e1, 2.209460984245205e2, -2.759285104469687e2, 1.38357751867269e2, -3.066479806614716e1, 2.506628277459239];
  const b = [-5.447609879822406e1, 1.615858368580409e2, -1.556989798598866e2, 6.680131188771972e1, -1.328068155288572e1];
  const c = [-7.784894002430293e-3, -3.223964580411365e-1, -2.400758277161838, -2.549732539343734, 4.374664141464968, 2.938163982698783];
  const d = [7.784695709041462e-3, 3.224671290700398e-1, 2.445134137142996, 3.754408661907416];
  const lo = 0.02425;
  if (q0 < lo) {
    const q = Math.sqrt(-2 * Math.log(q0));
    return (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  if (q0 > 1 - lo) {
    const q = Math.sqrt(-2 * Math.log(1 - q0));
    return -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5]) / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  const q = q0 - 0.5, r = q * q;
  return ((((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q) / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
}
