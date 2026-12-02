import { describe, expect, test } from 'vitest';
import { createCourse } from './course.ts';
import { DEFAULT_BIKE } from './physics.ts';
import {
  bestAveragePowerW,
  Ride,
  type RideOptions,
  type RideSample,
  rampTestFtpW,
  summarizeRide,
} from './ride.ts';

const rider = { riderMassKg: 75, ...DEFAULT_BIKE };

const flat = createCourse([
  { distanceM: 0, elevationM: 400 },
  { distanceM: 2000, elevationM: 400 },
]);

const hill = createCourse([
  { distanceM: 0, elevationM: 400 },
  { distanceM: 1000, elevationM: 400 },
  { distanceM: 2000, elevationM: 460 },
  { distanceM: 3000, elevationM: 400 },
]);

function newRide(options: Partial<RideOptions> = {}): Ride {
  return new Ride({ course: flat, rider, ...options });
}

function run(ride: Ride, seconds: number): void {
  for (let i = 0; i < seconds * ride.tickHz; i++) ride.tick();
}

describe('lifecycle', () => {
  test('does nothing before start', () => {
    const ride = newRide();
    ride.setInput({ powerW: 200 });
    run(ride, 5);
    expect(ride.state).toMatchObject({ status: 'ready', elapsedS: 0, distanceM: 0 });
  });

  test('rides once started and pedalling', () => {
    const ride = newRide();
    ride.setInput({ powerW: 200 });
    ride.start();
    run(ride, 10);
    const state = ride.state;
    expect(state.status).toBe('riding');
    expect(state.elapsedS).toBe(10);
    expect(state.movingS).toBe(10);
    expect(state.distanceM).toBeGreaterThan(0);
    expect(state.workJ).toBeCloseTo(2000);
  });

  test('finishes at the end of the course and stays there', () => {
    const ride = newRide();
    ride.setInput({ powerW: 250 });
    ride.start();
    run(ride, 600);
    const state = ride.state;
    expect(state.status).toBe('finished');
    expect(state.distanceM).toBe(flat.lengthM);
    expect(state.speedMps).toBe(0);
    const elapsed = state.elapsedS;
    run(ride, 10);
    expect(ride.state.elapsedS).toBe(elapsed);
    expect(ride.recording.events.at(-1)?.type).toBe('finish');
  });

  test('can be finished early', () => {
    const ride = newRide();
    ride.setInput({ powerW: 200 });
    ride.start();
    run(ride, 5);
    ride.finish();
    expect(ride.state.status).toBe('finished');
    expect(ride.state.distanceM).toBeLessThan(flat.lengthM);
  });

  test('ignores transitions that do not apply', () => {
    const ride = newRide();
    ride.pause();
    ride.resume();
    ride.finish();
    ride.lap();
    expect(ride.state.status).toBe('ready');
    expect(ride.recording.events).toEqual([]);
  });

  test('rejects an invalid tick rate', () => {
    expect(() => newRide({ tickHz: 0 })).toThrow(RangeError);
    expect(() => newRide({ tickHz: 2.5 })).toThrow(RangeError);
  });
});

describe('pausing', () => {
  test('user pause stops the clock on moving time and holds position', () => {
    const ride = newRide();
    ride.setInput({ powerW: 200 });
    ride.start();
    run(ride, 10);
    ride.pause();
    const paused = ride.state;
    run(ride, 30);
    expect(ride.state).toMatchObject({
      status: 'paused',
      pauseReason: 'user',
      movingS: paused.movingS,
      distanceM: paused.distanceM,
      elapsedS: 40,
    });
  });

  test('user pause is not lifted by pedalling, only by resume', () => {
    const ride = newRide();
    ride.setInput({ powerW: 200 });
    ride.start();
    run(ride, 5);
    ride.pause();
    run(ride, 5);
    expect(ride.state.status).toBe('paused');
    ride.resume();
    run(ride, 1);
    expect(ride.state.status).toBe('riding');
  });

  test('auto-pauses when the rider stops and the bike comes to rest', () => {
    const ride = newRide();
    ride.setInput({ powerW: 200 });
    ride.start();
    run(ride, 20);
    ride.setInput({ powerW: 0 });
    run(ride, 1);
    expect(ride.state.status).toBe('riding'); // still coasting
    run(ride, 600);
    expect(ride.state).toMatchObject({ status: 'paused', pauseReason: 'auto', speedMps: 0 });
  });

  test('auto-pause lifts as soon as the rider pedals again', () => {
    const ride = newRide();
    ride.start();
    run(ride, 3);
    expect(ride.state).toMatchObject({ status: 'paused', pauseReason: 'auto' });
    ride.setInput({ powerW: 150 });
    run(ride, 1);
    expect(ride.state.status).toBe('riding');
    expect(ride.state.movingS).toBeCloseTo(1.1); // one tick before the pause, then one second
  });

  test('pausing during an auto-pause makes it a user pause', () => {
    const ride = newRide();
    ride.start();
    run(ride, 1);
    ride.pause();
    ride.setInput({ powerW: 150 });
    run(ride, 2);
    expect(ride.state).toMatchObject({ status: 'paused', pauseReason: 'user' });
  });

  test('keeps coasting downhill without power instead of auto-pausing', () => {
    const descent = createCourse([
      { distanceM: 0, elevationM: 500 },
      { distanceM: 5000, elevationM: 200 },
    ]);
    const ride = newRide({ course: descent });
    ride.start();
    run(ride, 30);
    expect(ride.state.status).toBe('riding');
    expect(ride.state.speedMps).toBeGreaterThan(5);
  });

  test('auto-pause can be turned off', () => {
    const ride = newRide({ autoPause: false });
    ride.start();
    run(ride, 5);
    expect(ride.state.status).toBe('riding');
    expect(ride.state.movingS).toBe(5);
  });
});

describe('course following', () => {
  test('reports grade and elevation for the current position and counts ascent only', () => {
    const ride = newRide({ course: hill });
    ride.setInput({ powerW: 250 });
    ride.start();
    const grades = new Set<number>();
    while (ride.state.status !== 'finished') {
      ride.tick();
      grades.add(Math.round(ride.state.grade * 100));
    }
    expect([...grades]).toEqual([0, 6, -6]);
    expect(ride.state.ascentM).toBeCloseTo(60, 6);
    expect(ride.state.elevationM).toBe(400);
  });

  test('is slower uphill and faster downhill at the same power', () => {
    const ride = newRide({ course: hill });
    ride.setInput({ powerW: 250 });
    ride.start();
    const speedAt = (distanceM: number) => {
      while (ride.state.distanceM < distanceM) ride.tick();
      return ride.state.speedMps;
    };
    const flatSpeed = speedAt(900);
    const climbSpeed = speedAt(1900);
    const descentSpeed = speedAt(2900);
    expect(climbSpeed).toBeLessThan(flatSpeed);
    expect(descentSpeed).toBeGreaterThan(flatSpeed);
  });
});

describe('recording', () => {
  test('writes one sample per second of riding', () => {
    const ride = newRide();
    ride.setInput({ powerW: 200, cadenceRpm: 90, heartRateBpm: 140 });
    ride.start();
    run(ride, 30);
    const { samples } = ride.recording;
    expect(samples).toHaveLength(30);
    expect(samples.map((s) => s.elapsedS)).toEqual(Array.from({ length: 30 }, (_, i) => i + 1));
    expect(samples[29]).toMatchObject({ powerW: 200, cadenceRpm: 90, heartRateBpm: 140 });
    expect(samples[29]!.distanceM).toBe(ride.state.distanceM);
  });

  test('sample power is the mean over the second', () => {
    const ride = newRide();
    ride.start();
    ride.setInput({ powerW: 100 });
    run(ride, 0.5);
    ride.setInput({ powerW: 300 });
    run(ride, 0.5);
    expect(ride.recording.samples[0]!.powerW).toBeCloseTo(200);
  });

  test('records no samples while paused, and marks pause, resume and lap', () => {
    const ride = newRide();
    ride.setInput({ powerW: 200 });
    ride.start();
    run(ride, 10);
    ride.lap();
    ride.pause();
    run(ride, 60);
    ride.resume();
    run(ride, 10);
    expect(ride.recording.samples).toHaveLength(20);
    expect(ride.recording.events).toEqual([
      { type: 'start', elapsedS: 0 },
      { type: 'lap', elapsedS: 10 },
      { type: 'pause', elapsedS: 10, reason: 'user' },
      { type: 'resume', elapsedS: 70, reason: 'user' },
    ]);
    expect(ride.recording.samples[10]!.elapsedS).toBe(71);
  });

  test('a partial second before a pause is still recorded', () => {
    const ride = newRide();
    ride.setInput({ powerW: 200 });
    ride.start();
    run(ride, 2.5);
    ride.pause();
    expect(ride.recording.samples.map((s) => s.elapsedS)).toEqual([1, 2, 2.5]);
  });
});

describe('advance', () => {
  test('runs whole ticks and carries the remainder', () => {
    const ride = newRide({ autoPause: false });
    ride.start();
    ride.advance(0.25);
    expect(ride.state.elapsedS).toBeCloseTo(0.2);
    ride.advance(0.05);
    expect(ride.state.elapsedS).toBeCloseTo(0.3);
  });

  test('matches ticking directly regardless of how time is chunked', () => {
    const byTick = newRide();
    const byAdvance = newRide();
    for (const ride of [byTick, byAdvance]) {
      ride.setInput({ powerW: 220 });
      ride.start();
    }
    run(byTick, 60);
    for (let i = 0; i < 60 * 60; i++) byAdvance.advance(1 / 60);
    expect(byAdvance.state.elapsedS).toBeCloseTo(60, 0);
    expect(byAdvance.state.distanceM).toBeCloseTo(byTick.state.distanceM, 0);
  });

  test('drops time beyond the catch-up limit', () => {
    const ride = newRide({ autoPause: false, maxCatchUpS: 2 });
    ride.start();
    ride.advance(3600);
    expect(ride.state.elapsedS).toBe(2);
  });

  test('ignores zero, negative and non-finite time', () => {
    const ride = newRide({ autoPause: false });
    ride.start();
    ride.advance(0);
    ride.advance(-5);
    ride.advance(Number.NaN);
    expect(ride.state.elapsedS).toBe(0);
  });
});

describe('determinism', () => {
  test('the same inputs give an identical state and recording', () => {
    const play = () => {
      const ride = newRide({ course: hill });
      ride.start();
      for (let second = 0; second < 900; second++) {
        // Varying effort with a stop in the middle.
        const powerW = second > 200 && second < 260 ? 0 : 180 + 60 * Math.sin(second / 17);
        ride.setInput({ powerW, cadenceRpm: 85 });
        run(ride, 1);
      }
      return { state: ride.state, recording: ride.recording };
    };
    expect(play()).toEqual(play());
  });
});

describe('summarizeRide', () => {
  test('summarises a finished ride', () => {
    const ride = newRide({ course: hill });
    ride.setInput({ powerW: 250 });
    ride.start();
    run(ride, 1200);
    const summary = summarizeRide(ride);
    expect(summary.distanceM).toBe(3000);
    expect(summary.ascentM).toBeCloseTo(60, 6);
    expect(summary.avgPowerW).toBeCloseTo(250);
    expect(summary.maxPowerW).toBeCloseTo(250);
    expect(summary.avgSpeedMps).toBeCloseTo(3000 / summary.movingS);
    expect(summary.workKJ).toBeCloseTo((250 * summary.movingS) / 1000);
  });

  test('is all zeros for a ride that never started', () => {
    expect(summarizeRide(newRide())).toEqual({
      elapsedS: 0,
      movingS: 0,
      distanceM: 0,
      ascentM: 0,
      avgSpeedMps: 0,
      avgPowerW: 0,
      maxPowerW: 0,
      workKJ: 0,
    });
  });
});

describe('looping', () => {
  test('continues from the start of the course instead of finishing', () => {
    const ride = newRide({ course: hill, loop: true });
    ride.setInput({ powerW: 300 });
    ride.start();
    run(ride, 900);
    const state = ride.state;
    expect(state.status).toBe('riding');
    expect(state.distanceM).toBeGreaterThan(hill.lengthM * 2);
    expect(state.courseLaps).toBe(Math.floor(state.distanceM / hill.lengthM));
    expect(state.positionM).toBeCloseTo(state.distanceM % hill.lengthM, 6);
  });

  test('counts the climb once per lap', () => {
    const ride = newRide({ course: hill, loop: true });
    ride.setInput({ powerW: 300 });
    ride.start();
    run(ride, 900);
    const { courseLaps, positionM, ascentM } = ride.state;
    // 60 m per full lap, plus the part of the current lap.
    const partial = Math.min(60, Math.max(0, positionM - 1000) * 0.06);
    expect(ascentM).toBeCloseTo(courseLaps * 60 + partial, 3);
  });

  test('records the position along the course in each sample', () => {
    const ride = newRide({ course: hill, loop: true });
    ride.setInput({ powerW: 300 });
    ride.start();
    run(ride, 900);
    const last = ride.recording.samples.at(-1)!;
    expect(last.positionM).toBeCloseTo(last.distanceM % hill.lengthM, 6);
    expect(last.positionM).toBeLessThan(hill.lengthM);
  });

  test('without looping, position equals distance', () => {
    const ride = newRide({ course: hill });
    ride.setInput({ powerW: 300 });
    ride.start();
    run(ride, 60);
    expect(ride.state.positionM).toBe(ride.state.distanceM);
    expect(ride.state.courseLaps).toBe(0);
  });
});

describe('open-ended rides', () => {
  const short = createCourse([
    { distanceM: 0, elevationM: 400 },
    { distanceM: 100, elevationM: 400 },
  ]);

  test('wait at the end of the known road instead of finishing', () => {
    const ride = newRide({ course: short, openEnded: true });
    ride.start();
    ride.setInput({ powerW: 300 });
    run(ride, 60);
    expect(ride.state.status).toBe('riding');
    expect(ride.state.distanceM).toBe(100);
  });

  test('carry on along a longer course with a climb ahead', () => {
    const ride = newRide({ course: short, openEnded: true });
    ride.start();
    ride.setInput({ powerW: 250 });
    run(ride, 5);
    const at = ride.state.distanceM;
    ride.setCourse(
      createCourse([
        { distanceM: 0, elevationM: 400 },
        { distanceM: 100, elevationM: 400 },
        { distanceM: 1100, elevationM: 500 },
      ]),
    );
    expect(ride.state.distanceM).toBe(at);
    run(ride, 60);
    expect(ride.state.distanceM).toBeGreaterThan(100);
    expect(ride.state.grade).toBeCloseTo(0.1);
    expect(ride.state.ascentM).toBeGreaterThan(0);
  });

  test('refuse a course that ends behind the rider, or a closed ride', () => {
    const ride = newRide({ course: flat, openEnded: true });
    ride.start();
    ride.setInput({ powerW: 300 });
    run(ride, 30);
    expect(() => ride.setCourse(short)).toThrow(RangeError);
    expect(() => newRide().setCourse(flat)).toThrow();
    expect(() => newRide({ loop: true, openEnded: true })).toThrow(RangeError);
  });
});

describe('best average power and the ramp test', () => {
  const samples = (powers: number[]): RideSample[] =>
    powers.map((powerW, i) => ({
      elapsedS: i + 1,
      distanceM: 0,
      positionM: 0,
      speedMps: 0,
      elevationM: 0,
      grade: 0,
      powerW,
      cadenceRpm: null,
      heartRateBpm: null,
    }));

  test('finds the best window', () => {
    const powers = [...Array(30).fill(100), ...Array(60).fill(300), ...Array(30).fill(100)];
    expect(bestAveragePowerW(samples(powers), 60)).toBe(300);
    expect(bestAveragePowerW(samples(powers), 120)).toBe(200);
  });

  test('is null when the ride is shorter than the window', () => {
    expect(bestAveragePowerW(samples([200, 200]), 60)).toBeNull();
    expect(rampTestFtpW(samples([200, 200]))).toBeNull();
  });

  test('a ramp test takes 75 % of the best minute', () => {
    // One-minute steps of 20 W from 100 W; the rider fails during the 300 W step.
    const powers: number[] = [];
    for (let w = 100; w <= 280; w += 20) powers.push(...Array(60).fill(w));
    powers.push(...Array(20).fill(300));
    // Best minute: 40 s at 280 W and 20 s at 300 W.
    const best = (40 * 280 + 20 * 300) / 60;
    expect(rampTestFtpW(samples(powers))).toBe(Math.round(best * 0.75));
  });
});
