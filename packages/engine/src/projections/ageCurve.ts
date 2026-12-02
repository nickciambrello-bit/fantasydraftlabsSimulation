// Age curves for next-season value (keepers). Built from real NFL seasons by
// scripts/build-age-curves.mjs; see docs/backtests/keeper-age-curves.md.
//
// factor: expected next-season production relative to a typical starter at
// the position (1.00 = typical, 0.84 = 16% less). low/high: the middle half of
// outcomes (25th-75th percentile) on the same scale, so a range can be shown.
// Only positions whose curve improved the backtest are "applied"; the others
// return a factor of 1 but still give a range.
import data from "../../data/age-curves.json";

type Curve = { samples: number; applied: boolean; factor: number[]; low: number[]; high: number[] };
const curves = data as unknown as { ages: number[]; positions: Record<string, Curve> };

function interpolate(values: number[], age: number): number {
  const ages = curves.ages;
  const a = Math.max(ages[0], Math.min(ages[ages.length - 1], age));
  const i = Math.min(ages.length - 2, Math.floor(a - ages[0]));
  const t = a - ages[i];
  return values[i] * (1 - t) + values[i + 1] * t;
}

/** Age in years on 1 September of `season` (the age curves' convention). */
export function ageOnSeasonStart(birthDate: string | null | undefined, season: number): number | null {
  if (!birthDate) return null;
  const born = Date.parse(birthDate);
  if (Number.isNaN(born)) return null;
  return (Date.UTC(season, 8, 1) - born) / (365.25 * 864e5);
}

/** Next-season production multiplier for a player of this position and age this season. */
export function ageFactor(position: string, age: number | null | undefined): number {
  const curve = curves.positions[position];
  if (!curve || !curve.applied || age == null || !Number.isFinite(age)) return 1;
  return interpolate(curve.factor, age);
}

/** Middle-half range of next-season production on the same scale (a typical player ~0.6-1.3). */
export function ageRange(position: string, age: number | null | undefined): { low: number; high: number } | null {
  const curve = curves.positions[position];
  if (!curve) return null;
  const a = age == null || !Number.isFinite(age) ? 26 : age;
  const f = curve.applied ? 1 : 1 / interpolate(curve.factor, a); // keep unapplied ranges centred on 1
  return { low: interpolate(curve.low, a) * f, high: interpolate(curve.high, a) * f };
}
