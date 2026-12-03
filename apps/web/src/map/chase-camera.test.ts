import { describe, expect, it } from 'vitest';
import {
  CAMERA_ABOVE_M,
  CAMERA_BEHIND_M,
  ChaseCamera,
  type ChaseRoad,
  roadHeading,
  viewMoved,
} from './chase-camera.ts';

const clamp = (d: number, max: number) => Math.max(0, Math.min(max, d));

/** 2 km due north at 500 m. */
const north: ChaseRoad = {
  at: (d) => ({ e: 0, n: clamp(d, 2000) }),
  heightAt: () => 500,
};
/** 1 km north, then a right angle to the east. */
const corner: ChaseRoad = {
  at: (d) => (d < 1000 ? { e: 0, n: Math.max(0, d) } : { e: clamp(d, 2000) - 1000, n: 1000 }),
  heightAt: () => 500,
};
const flat = () => 500;
const FRAME_S = 1 / 60;

describe('roadHeading', () => {
  it('follows a straight road, also at both ends', () => {
    for (const d of [0, 1000, 2000]) expect(roadHeading(north, d)).toBeCloseTo(0);
  });

  it('turns gradually through a corner', () => {
    const headings = [900, 960, 1000, 1030, 1080].map((d) => roadHeading(corner, d)!);
    expect(headings[0]).toBeCloseTo(0);
    expect(headings[4]).toBeCloseTo(Math.PI / 2);
    for (let i = 1; i < headings.length; i++) {
      expect(headings[i]!).toBeGreaterThan(headings[i - 1]!);
    }
  });

  it('is undecided where the road doubles back', () => {
    const back: ChaseRoad = { ...north, at: (d) => ({ e: 0, n: -Math.abs(d - 1000) }) };
    expect(roadHeading({ ...back, at: () => ({ e: 1, n: 1 }) }, 1000)).toBeNull();
  });
});

describe('ChaseCamera', () => {
  it('starts behind and above the rider', () => {
    const view = new ChaseCamera().update(north, { distanceM: 500, speedMps: 0 }, flat, FRAME_S);
    expect(view.target).toEqual({ e: 0, n: 500 });
    expect(view.eye.n).toBeCloseTo(500 - CAMERA_BEHIND_M);
    expect(view.eyeHeightM).toBeCloseTo(500 + CAMERA_ABOVE_M);
    expect(view.inTunnel).toBe(false);
  });

  it('moves evenly although the ride reports only ten times a second', () => {
    const camera = new ChaseCamera();
    const speedMps = 10;
    const positions: number[] = [];
    for (let frame = 0; frame < 300; frame++) {
      const reported = (Math.floor(frame / 6) * 6 * speedMps) / 60;
      const view = camera.update(north, { distanceM: reported, speedMps }, flat, FRAME_S);
      positions.push(view.target.n);
    }
    const steps = positions.slice(120).map((p, i, all) => (i === 0 ? null : p - all[i - 1]!));
    for (const step of steps) {
      if (step === null) continue;
      expect(step).toBeGreaterThan(0.12);
      expect(step).toBeLessThan(0.21);
    }
    expect(positions.at(-1)!).toBeCloseTo(50, -1);
  });

  it('jumps to the start of a new lap instead of racing back', () => {
    const camera = new ChaseCamera();
    camera.update(north, { distanceM: 1990, speedMps: 10 }, flat, FRAME_S);
    const view = camera.update(north, { distanceM: 2, speedMps: 10 }, flat, FRAME_S);
    expect(view.target.n).toBe(2);
  });

  it('stays level on a bridge over a gorge', () => {
    const gorge = (p: { n: number }) => (p.n > 600 ? 400 : 500);
    const camera = new ChaseCamera();
    camera.update(north, { distanceM: 590, speedMps: 0 }, gorge, FRAME_S);
    const view = camera.update(north, { distanceM: 650, speedMps: 0 }, gorge, 10);
    expect(view.targetHeightM).toBeCloseTo(500);
    expect(view.inTunnel).toBe(false);
  });

  it('follows on the mountain above a tunnel', () => {
    const view = new ChaseCamera().update(
      north,
      { distanceM: 500, speedMps: 0 },
      () => 700,
      FRAME_S,
    );
    expect(view.inTunnel).toBe(true);
    expect(view.targetHeightM).toBe(700);
    expect(view.eyeHeightM).toBeCloseTo(700 + CAMERA_ABOVE_M);
  });

  it('rises over a hillside behind the rider', () => {
    const hill = (p: { n: number }) => (p.n < 450 ? 560 : 500);
    const view = new ChaseCamera().update(north, { distanceM: 500, speedMps: 0 }, hill, FRAME_S);
    for (const part of [0.7, 1]) {
      const sightM = view.targetHeightM + (view.eyeHeightM - view.targetHeightM) * part;
      expect(sightM).toBeGreaterThan(560);
    }
  });

  it('settles when the rider stops, so nothing needs drawing', () => {
    const camera = new ChaseCamera();
    const rider = { distanceM: 990, speedMps: 0 };
    let previous = camera.update(corner, { ...rider, distanceM: 960 }, flat, FRAME_S);
    for (let i = 0; i < 1200; i++) previous = camera.update(corner, rider, flat, FRAME_S);
    expect(viewMoved(previous, camera.update(corner, rider, flat, FRAME_S))).toBe(false);
  });

  it('works before any terrain has loaded', () => {
    const view = new ChaseCamera().update(
      north,
      { distanceM: 500, speedMps: 0 },
      () => null,
      FRAME_S,
    );
    expect(view.targetHeightM).toBe(500);
    expect(view.inTunnel).toBe(false);
  });
});
