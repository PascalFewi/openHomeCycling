/**
 * Turning raw terrain heights along a road into an elevation profile that is pleasant to ride.
 *
 * Heights sampled from a terrain model are noisy along a road: the model cell next to the road
 * can be a cutting, an embankment or a wall, which shows up as short, steep spikes. Sent to a
 * trainer, those spikes feel like hitting a kerb. Smoothing over a few tens of metres removes
 * them without flattening real climbs, which change gradient over hundreds of metres.
 *
 * Bridges and tunnels need more than smoothing and are handled in milestone 6.
 */

export interface ProfileOptions {
  /** Width of the moving-average window in metres. Default 60. */
  smoothingWindowM?: number;
  /**
   * Largest grade allowed between two samples, as a fraction. Steeper steps are treated as
   * errors and limited. Default 0.25; few Swiss roads exceed 20 %.
   */
  maxGrade?: number;
}

/**
 * Centred moving average of `values` over a window of `windowM` metres of distance. Near the
 * ends the window shrinks, so the first and last values stay close to the originals.
 */
export function smoothByDistance(
  distancesM: readonly number[],
  values: readonly number[],
  windowM: number,
): number[] {
  if (distancesM.length !== values.length) {
    throw new RangeError('distances and values must have the same length');
  }
  if (!(windowM > 0)) return [...values];
  const half = windowM / 2;
  const smoothed: number[] = [];
  let start = 0;
  let end = 0; // exclusive
  let sum = 0;
  for (let i = 0; i < values.length; i++) {
    const centre = distancesM[i]!;
    const reach = Math.min(half, centre - distancesM[0]!, distancesM.at(-1)! - centre);
    while (end < values.length && distancesM[end]! <= centre + reach + 1e-9) sum += values[end++]!;
    while (distancesM[start]! < centre - reach - 1e-9) sum -= values[start++]!;
    smoothed.push(sum / (end - start));
  }
  return smoothed;
}

/** Limit the grade between consecutive samples, keeping the first elevation fixed. */
export function limitGrade(
  distancesM: readonly number[],
  elevationsM: readonly number[],
  maxGrade: number,
): number[] {
  const limited = [elevationsM[0]!];
  for (let i = 1; i < elevationsM.length; i++) {
    const run = distancesM[i]! - distancesM[i - 1]!;
    const rise = elevationsM[i]! - elevationsM[i - 1]!;
    const maxRise = maxGrade * run;
    limited.push(limited[i - 1]! + Math.max(-maxRise, Math.min(maxRise, rise)));
  }
  return limited;
}

/** Build a smoothed elevation profile from heights sampled along a track. */
export function buildProfile(
  distancesM: readonly number[],
  elevationsM: readonly number[],
  options: ProfileOptions = {},
): { distanceM: number; elevationM: number }[] {
  const smoothed = smoothByDistance(distancesM, elevationsM, options.smoothingWindowM ?? 60);
  const limited = limitGrade(distancesM, smoothed, options.maxGrade ?? 0.25);
  return distancesM.map((distanceM, i) => ({ distanceM, elevationM: limited[i]! }));
}

/** Total metres climbed, counting every rise between consecutive samples. */
export function totalAscent(elevationsM: readonly number[]): number {
  let ascent = 0;
  for (let i = 1; i < elevationsM.length; i++) {
    ascent += Math.max(0, elevationsM[i]! - elevationsM[i - 1]!);
  }
  return ascent;
}
