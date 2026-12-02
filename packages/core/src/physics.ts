/**
 * Longitudinal bike physics: how fast a rider goes for a given power on a given slope.
 *
 * Model: the standard cycling power balance (gravity, rolling resistance, air drag, drivetrain
 * loss, inertia) for a point mass. See Danek, Slawinski and Stanoev, arXiv:2005.04229.
 * Not modelled yet: wind, drafting, wheel rotational inertia, altitude-dependent air density.
 *
 * All units are SI. `grade` is rise over distance as a fraction (0.08 = 8 %).
 */

export interface RiderProfile {
  riderMassKg: number;
  bikeMassKg: number;
  /** Drag area in m². About 0.32 riding on the hoods, 0.25 in an aero position. */
  cdA: number;
  /** Rolling resistance coefficient. About 0.004 for road tyres on asphalt. */
  crr: number;
  /** Share of pedal power that reaches the rear wheel, 0 to 1. */
  drivetrainEfficiency: number;
}

export const DEFAULT_BIKE = {
  bikeMassKg: 9,
  cdA: 0.32,
  crr: 0.004,
  drivetrainEfficiency: 0.975,
} as const satisfies Omit<RiderProfile, 'riderMassKg'>;

export interface Environment {
  /** kg/m³. 1.225 is sea level at 15 °C. */
  airDensity: number;
  /** m/s². */
  gravity: number;
  /**
   * Upper speed limit in m/s. A virtual rider cannot brake, so this stands in for braking on
   * long steep descents.
   */
  maxSpeedMps: number;
}

export const DEFAULT_ENVIRONMENT: Environment = {
  airDensity: 1.225,
  gravity: 9.80665,
  maxSpeedMps: 25,
};

export interface PhysicsParams extends Environment {
  totalMassKg: number;
  cdA: number;
  crr: number;
  drivetrainEfficiency: number;
}

export function createPhysicsParams(
  rider: RiderProfile,
  environment: Partial<Environment> = {},
): PhysicsParams {
  const params: PhysicsParams = {
    ...DEFAULT_ENVIRONMENT,
    ...environment,
    totalMassKg: rider.riderMassKg + rider.bikeMassKg,
    cdA: rider.cdA,
    crr: rider.crr,
    drivetrainEfficiency: rider.drivetrainEfficiency,
  };
  requirePositive('riderMassKg', rider.riderMassKg);
  requirePositive('bikeMassKg', rider.bikeMassKg);
  requireNonNegative('cdA', params.cdA);
  requireNonNegative('crr', params.crr);
  requirePositive('drivetrainEfficiency', params.drivetrainEfficiency);
  if (params.drivetrainEfficiency > 1) {
    throw new RangeError('drivetrainEfficiency must not exceed 1');
  }
  requireNonNegative('airDensity', params.airDensity);
  requirePositive('gravity', params.gravity);
  requirePositive('maxSpeedMps', params.maxSpeedMps);
  return params;
}

/** Sine and cosine of the slope angle for a grade given as rise over distance travelled. */
function slope(grade: number): { sin: number; cos: number } {
  const sin = Math.max(-1, Math.min(1, grade));
  return { sin, cos: Math.sqrt(1 - sin * sin) };
}

/**
 * Force opposing forward motion at a given speed, in newtons. Negative on descents steep enough
 * that gravity outweighs rolling resistance and drag.
 */
export function resistingForce(params: PhysicsParams, speedMps: number, grade: number): number {
  const { sin, cos } = slope(grade);
  const weight = params.totalMassKg * params.gravity;
  const gravity = weight * sin;
  const rolling = params.crr * weight * cos;
  const drag = 0.5 * params.airDensity * params.cdA * speedMps * speedMps;
  return gravity + rolling + drag;
}

/**
 * Advance speed by one time step.
 *
 * External forces are applied as an acceleration and the result is clamped at zero, so the bike
 * never rolls backwards and rolling resistance cannot push a stationary bike. Pedal power is
 * added as kinetic energy, which avoids the singularity of `force = power / speed` at standstill
 * and is exact when power is the only influence.
 *
 * The two are combined as half a step of forces, a full step of power, then half a step of
 * forces. Applying them one after the other in full steps is only first-order accurate and
 * settles measurably fast on steep climbs (about 2.5 % at 12 % grade with a 0.1 s step).
 */
export function stepSpeed(
  params: PhysicsParams,
  speedMps: number,
  powerW: number,
  grade: number,
  dtSeconds: number,
): number {
  const mass = params.totalMassKg;
  const half = dtSeconds / 2;
  const deceleration = (v: number) => resistingForce(params, v, grade) / mass;
  // Midpoint rule: drag changes with speed, and a plain Euler step leaves a visible bias at
  // high speed.
  const applyForces = (v: number) => {
    const midpoint = Math.max(0, v - deceleration(v) * (half / 2));
    return Math.max(0, v - deceleration(midpoint) * half);
  };

  const wheelPowerW = Math.max(0, powerW) * params.drivetrainEfficiency;
  const coasting = applyForces(speedMps);
  const pedalled = Math.sqrt(coasting * coasting + (2 * wheelPowerW * dtSeconds) / mass);
  return Math.min(applyForces(pedalled), params.maxSpeedMps);
}

/**
 * Speed at which the given power exactly balances the resisting forces. Used for estimates and
 * as an independent check on `stepSpeed`.
 */
export function steadyStateSpeed(params: PhysicsParams, powerW: number, grade: number): number {
  const wheelPowerW = Math.max(0, powerW) * params.drivetrainEfficiency;
  const { sin, cos } = slope(grade);
  const constantForce = params.totalMassKg * params.gravity * (sin + params.crr * cos);
  const dragFactor = 0.5 * params.airDensity * params.cdA;

  if (wheelPowerW === 0 && constantForce >= 0) return 0;

  // Solve v * (constantForce + dragFactor * v²) = wheelPower for the largest root by bisection.
  const excessPower = (v: number) => v * (constantForce + dragFactor * v * v) - wheelPowerW;
  let low = constantForce < 0 && dragFactor > 0 ? Math.sqrt(-constantForce / (3 * dragFactor)) : 0;
  let high = params.maxSpeedMps;
  if (excessPower(high) <= 0) return high;
  for (let i = 0; i < 60; i++) {
    const mid = (low + high) / 2;
    if (excessPower(mid) > 0) high = mid;
    else low = mid;
  }
  return (low + high) / 2;
}

function requirePositive(name: string, value: number): void {
  if (!Number.isFinite(value) || value <= 0) {
    throw new RangeError(`${name} must be a positive number, got ${value}`);
  }
}

function requireNonNegative(name: string, value: number): void {
  if (!Number.isFinite(value) || value < 0) {
    throw new RangeError(`${name} must be zero or a positive number, got ${value}`);
  }
}
