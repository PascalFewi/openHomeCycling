import type { Lv95Point } from '@ohc/geo';

/** Horizontal distance from the camera back to the rider. */
export const CAMERA_BEHIND_M = 100;
/** Height of the camera above the rider on open ground. */
export const CAMERA_ABOVE_M = 27;
/** The camera stays this far above the terrain; its line of sight less, down to 0 at the rider. */
const CLEARANCE_M = 12;
/** Road this far under the terrain counts as a tunnel; less can be a cutting or smoothing. */
const TUNNEL_COVER_M = 10;

/** Road averaged behind and ahead of the rider for the viewing direction. */
const HEADING_BEHIND_M = 60;
const HEADING_AHEAD_M = 90;
const HEADING_SAMPLES = 6;

const TURN_S = 0.9;
const HEIGHT_S = 0.8;
const DISTANCE_S = 0.4;
/** A jump in distance larger than this is a new lap or a long pause, not riding. */
const SNAP_M = 100;

/** What the camera needs to know about the road. Distances outside the road are clamped. */
export interface ChaseRoad {
  at: (distanceM: number) => Lv95Point;
  heightAt: (distanceM: number) => number;
}

/** Terrain height, or null where it is not loaded yet. */
export type TerrainHeight = (point: Lv95Point) => number | null;

export interface ChaseView {
  eye: Lv95Point;
  eyeHeightM: number;
  /** The rider, or the ground above them in a tunnel. */
  target: Lv95Point;
  targetHeightM: number;
  inTunnel: boolean;
}

/**
 * The direction to look in, in radians clockwise from grid north: from the middle of the road
 * just ridden to the middle of the road ahead, so bends turn the view gradually. Null where the
 * road doubles back on itself.
 */
export function roadHeading(road: ChaseRoad, distanceM: number): number | null {
  const middle = (fromM: number, toM: number): Lv95Point => {
    let e = 0;
    let n = 0;
    for (let i = 0; i < HEADING_SAMPLES; i++) {
      const p = road.at(fromM + ((toM - fromM) * i) / (HEADING_SAMPLES - 1));
      e += p.e / HEADING_SAMPLES;
      n += p.n / HEADING_SAMPLES;
    }
    return { e, n };
  };
  const behind = middle(distanceM - HEADING_BEHIND_M, distanceM);
  const ahead = middle(distanceM, distanceM + HEADING_AHEAD_M);
  const de = ahead.e - behind.e;
  const dn = ahead.n - behind.n;
  return Math.hypot(de, dn) < 5 ? null : Math.atan2(de, dn);
}

/** Share of the way to go towards a target in `dtS`, for a smoothing time of `timeS`. */
const share = (dtS: number, timeS: number) => 1 - Math.exp(-dtS / timeS);

/** The signed angle from `a` to `b`, the short way round. */
const turn = (a: number, b: number) => Math.atan2(Math.sin(b - a), Math.cos(b - a));

/**
 * A camera that follows the rider from behind and above. The ride reports its position ten
 * times a second; this moves smoothly between those reports, one call per drawn frame.
 */
export class ChaseCamera {
  #distanceM: number | null = null;
  #heading = 0;
  #targetHeightM = 0;
  #eyeHeightM = 0;

  update(
    road: ChaseRoad,
    rider: { distanceM: number; speedMps: number },
    terrain: TerrainHeight,
    dtS: number,
  ): ChaseView {
    const last = this.#distanceM;
    const snap = last === null || Math.abs(rider.distanceM - last) > SNAP_M;
    let distanceM = rider.distanceM;
    if (!snap) {
      const moved = last + rider.speedMps * dtS;
      distanceM = moved + (rider.distanceM - moved) * share(dtS, DISTANCE_S);
    }
    this.#distanceM = distanceM;

    const heading = roadHeading(road, distanceM);
    if (heading !== null) {
      this.#heading = snap
        ? heading
        : this.#heading + turn(this.#heading, heading) * share(dtS, TURN_S);
    }

    const target = road.at(distanceM);
    const roadHeightM = road.heightAt(distanceM);
    const groundM = terrain(target);
    // On a bridge the road is above the terrain; in a tunnel, follow on the mountain above.
    const wantedTargetM = Math.max(roadHeightM, groundM ?? roadHeightM);
    this.#targetHeightM = snap
      ? wantedTargetM
      : this.#targetHeightM + (wantedTargetM - this.#targetHeightM) * share(dtS, HEIGHT_S);

    const back = (m: number): Lv95Point => ({
      e: target.e - Math.sin(this.#heading) * m,
      n: target.n - Math.cos(this.#heading) * m,
    });
    const eye = back(CAMERA_BEHIND_M);
    let wantedEyeM = this.#targetHeightM + CAMERA_ABOVE_M;
    // High enough that no hillside stands between the camera and the rider.
    for (const part of [0.4, 0.7, 1]) {
      const ground = terrain(back(CAMERA_BEHIND_M * part));
      if (ground === null) continue;
      const needed = this.#targetHeightM + (ground - this.#targetHeightM) / part + CLEARANCE_M;
      wantedEyeM = Math.max(wantedEyeM, needed);
    }
    this.#eyeHeightM = snap
      ? wantedEyeM
      : this.#eyeHeightM + (wantedEyeM - this.#eyeHeightM) * share(dtS, HEIGHT_S);

    return {
      eye,
      eyeHeightM: this.#eyeHeightM,
      target,
      targetHeightM: this.#targetHeightM,
      inTunnel: groundM !== null && groundM - roadHeightM > TUNNEL_COVER_M,
    };
  }
}

/** Whether two views differ by enough to be worth drawing again. */
export function viewMoved(a: ChaseView | null, b: ChaseView): boolean {
  if (!a) return true;
  const apart = (p: Lv95Point, q: Lv95Point) => Math.hypot(p.e - q.e, p.n - q.n);
  return (
    apart(a.eye, b.eye) > 0.02 ||
    apart(a.target, b.target) > 0.02 ||
    Math.abs(a.eyeHeightM - b.eyeHeightM) > 0.02 ||
    Math.abs(a.targetHeightM - b.targetHeightM) > 0.02
  );
}
