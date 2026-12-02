import { describe, expect, test } from 'vitest';
import type { Workout } from './workout.ts';
import { WorkoutPlayer } from './workout-player.ts';

const workout: Workout = {
  version: 1,
  id: 'w',
  name: 'Test',
  description: '',
  author: '',
  tags: [],
  powerUnit: 'ftp',
  steps: [
    { type: 'ramp', role: 'warmup', durationS: 100, from: 0.5, to: 1, cadenceRpm: 90 },
    {
      type: 'intervals',
      repeat: 2,
      onDurationS: 30,
      offDurationS: 20,
      onPower: 1.2,
      offPower: 0.4,
      cues: [
        { offsetS: 0, text: 'Go!' },
        { offsetS: 50, text: 'Again', durationS: 5 },
      ],
    },
    { type: 'free', durationS: 60 },
  ],
};

function play(seconds: number, options = {}): WorkoutPlayer {
  const player = new WorkoutPlayer(workout, { ftpW: 200, ...options });
  player.advance(seconds);
  return player;
}

describe('targets', () => {
  test('a ramp interpolates in watts', () => {
    expect(play(0).state).toMatchObject({ targetW: 100, cadenceRpm: 90, status: 'active' });
    expect(play(50).state.targetW).toBe(150);
  });

  test('moves through interval parts', () => {
    expect(play(100).state).toMatchObject({ targetW: 240, segmentRemainingS: 30 });
    expect(play(130).state).toMatchObject({ targetW: 80, segmentRemainingS: 20 });
    expect(play(150).state.segment).toMatchObject({ kind: 'on', repetition: 2 });
  });

  test('a free step has no target', () => {
    const state = play(205).state;
    expect(state.segment?.kind).toBe('free');
    expect(state.targetW).toBeNull();
  });

  test('is complete after the last step', () => {
    const state = play(260).state;
    expect(state).toMatchObject({ status: 'complete', segment: null, targetW: null });
    expect(state.totalS).toBe(260);
  });

  test('shows the next target', () => {
    expect(play(10).state).toMatchObject({ nextTargetW: 240 });
    expect(play(240).state).toMatchObject({ next: null, nextTargetW: null });
  });

  test('targets in watts are used as they are', () => {
    const watts = new WorkoutPlayer(
      { ...workout, powerUnit: 'watts', steps: [{ type: 'steady', durationS: 60, power: 210 }] },
      { ftpW: 300 },
    );
    expect(watts.state.targetW).toBe(210);
  });
});

describe('rider controls', () => {
  test('bias scales every target and is limited', () => {
    const player = play(100, { bias: 1.05 });
    expect(player.state.targetW).toBe(252);
    player.setBias(3);
    expect(player.bias).toBe(1.5);
    player.setBias(0.1);
    expect(player.bias).toBe(0.5);
  });

  test('skip ends the current part and shortens the workout', () => {
    const player = play(110);
    player.skip();
    expect(player.state).toMatchObject({ targetW: 80, segmentElapsedS: 0, totalS: 240 });
    player.advance(20);
    expect(player.state.segment).toMatchObject({ kind: 'on', repetition: 2 });
  });

  test('extend lengthens the current part; a ramp holds its end target', () => {
    const player = play(90);
    player.extend(30);
    expect(player.state).toMatchObject({ segmentRemainingS: 40, totalS: 290 });
    player.advance(20);
    expect(player.state).toMatchObject({ targetW: 200, segmentRemainingS: 20 });
    player.advance(20);
    expect(player.state.targetW).toBe(240);
  });

  test('skip and extend do nothing once complete', () => {
    const player = play(300);
    player.skip();
    player.extend(60);
    expect(player.state.status).toBe('complete');
    expect(player.state.totalS).toBe(260);
  });
});

describe('cues', () => {
  test('shows a cue from its offset for its duration', () => {
    expect(play(99).state.cue).toBeNull();
    expect(play(100).state.cue).toBe('Go!');
    expect(play(109).state.cue).toBe('Go!');
    expect(play(110).state.cue).toBeNull();
    expect(play(152).state.cue).toBe('Again');
    expect(play(155).state.cue).toBeNull();
  });

  test('cues move with skipped time', () => {
    const player = play(50);
    player.skip(); // The warm-up ends 50 s early, so the intervals start now.
    expect(player.state.cue).toBe('Go!');
  });
});

test('an empty workout is complete at once', () => {
  const player = new WorkoutPlayer({ ...workout, steps: [] }, { ftpW: 200 });
  expect(player.state).toMatchObject({ status: 'complete', totalS: 0 });
});
