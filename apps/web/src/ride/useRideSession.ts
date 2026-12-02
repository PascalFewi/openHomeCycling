import {
  createCourse,
  DEFAULT_BIKE,
  Ride,
  type RideState,
  summarizeRide,
  type TrainerCommand,
  TrainerControl,
  type Workout,
  WorkoutPlayer,
  type WorkoutPlayerState,
  type WorkoutSegment,
} from '@ohc/core';
import type { PreparedRoute } from '@ohc/geo';
import type { Trainer } from '@ohc/trainer';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { Settings } from '../settings.ts';
import type { FinishedRide } from './export.ts';

const TICK_MS = 100;
/**
 * Browsers slow down timers in background tabs, to once a minute after a while. Catching up on
 * up to two minutes keeps the ride clock right when the rider switches to another tab.
 */
const MAX_CATCH_UP_S = 120;

/** The course used when a workout is ridden without a route: 10 km of flat road, looped. */
const FLAT_ROAD = createCourse(
  [
    { distanceM: 0, elevationM: 400 },
    { distanceM: 10_000, elevationM: 400 },
  ],
  'Flat road',
);

/** What to ride: a route, a workout, or both. Without a route the ride is on a flat road. */
export interface RideSetup {
  route: PreparedRoute | null;
  workout: Workout | null;
}

export function rideName(setup: RideSetup): string {
  const { route, workout } = setup;
  if (workout && route) return `${workout.name} on ${route.name}`;
  return workout?.name ?? route?.name ?? 'Flat road';
}

export interface WorkoutSession {
  state: WorkoutPlayerState;
  timeline: WorkoutSegment[];
  /** Power ridden, one value per second of riding. */
  actualW: number[];
  /** Whether the trainer holds the targets (ERG) or follows the road. */
  erg: boolean;
  /** False when the trainer cannot do ERG at all. */
  ergAvailable: boolean;
  toggleErg: () => void;
  skip: () => void;
  extend: (seconds: number) => void;
  /** Change the target multiplier by a step, for example +0.01 for one percent harder. */
  adjustBias: (delta: number) => void;
}

export interface RideSession {
  name: string;
  state: RideState;
  /** The gradient the trainer was last asked for, or null while in ERG or before the start. */
  feltGrade: number | null;
  /** The ERG target last sent, or null while following the road. */
  ergTargetW: number | null;
  workout: WorkoutSession | null;
  start: () => void;
  togglePause: () => void;
  lap: () => void;
  finish: () => void;
}

/**
 * Runs one ride: feeds trainer readings into the engine, advances it in real time, plays the
 * workout if there is one, and tells the trainer what to do. Calls `onFinished` once when the
 * ride ends.
 */
export function useRideSession(options: {
  setup: RideSetup;
  settings: Settings;
  trainer: Trainer | null;
  heartRateBpm: number | null;
  onFinished: (ride: FinishedRide) => void;
  log: (message: string) => void;
}): RideSession {
  const { setup, settings, trainer, log } = options;
  const name = rideName(setup);

  const [ride] = useState(
    () =>
      new Ride({
        course: setup.route ? createCourse(setup.route.profile, setup.route.name) : FLAT_ROAD,
        rider: {
          ...DEFAULT_BIKE,
          riderMassKg: settings.riderMassKg,
          bikeMassKg: settings.bikeMassKg,
        },
        maxCatchUpS: MAX_CATCH_UP_S,
        // A workout runs on time, so the route starts over if it is too short.
        loop: setup.workout !== null || setup.route === null,
      }),
  );
  const [player] = useState(() =>
    setup.workout ? new WorkoutPlayer(setup.workout, { ftpW: settings.ftpW }) : null,
  );
  const [control] = useState(() => {
    const range = trainer?.capabilities.powerRange;
    return new TrainerControl({
      grade: { difficulty: settings.trainerDifficulty, maxGrade: settings.maxTrainerGrade },
      minPowerW: range?.minW,
      maxPowerW: range?.maxW,
      powerIncrementW: range?.incrementW,
    });
  });
  const ergAvailable = trainer?.capabilities.erg ?? false;

  const [state, setState] = useState<RideState>(() => ride.state);
  const [workoutState, setWorkoutState] = useState(() => player?.state ?? null);
  const [timeline, setTimeline] = useState(() => player?.timeline ?? []);
  const [feltGrade, setFeltGrade] = useState<number | null>(null);
  const [ergTargetW, setErgTargetW] = useState<number | null>(null);
  const [erg, setErg] = useState(ergAvailable);
  const ergRef = useRef(erg);
  ergRef.current = erg;

  const startedAt = useRef<Date | null>(null);
  const finishedReported = useRef(false);
  const heartRate = useRef(options.heartRateBpm);
  heartRate.current = options.heartRateBpm;
  const onFinished = useRef(options.onFinished);
  onFinished.current = options.onFinished;

  // Trainer readings go straight into the engine. A strap's heart rate wins over the trainer's.
  useEffect(() => {
    if (!trainer) return;
    const off = trainer.onMeasurement((m) =>
      ride.setInput({
        powerW: m.powerW,
        cadenceRpm: m.cadenceRpm,
        heartRateBpm: heartRate.current ?? m.heartRateBpm,
      }),
    );
    // After a reconnection the trainer has forgotten its mode and target; send them again.
    const offConnection = trainer.onConnectionChange((s) => {
      if (s === 'connected') control.reset();
    });
    return () => {
      off();
      offConnection();
      ride.setInput({ powerW: 0 });
    };
  }, [trainer, ride, control]);

  const send = useCallback(
    (command: TrainerCommand) => {
      const describe = (error: unknown) => (error instanceof Error ? error.message : String(error));
      if (command.kind === 'grade') {
        setFeltGrade(command.grade);
        setErgTargetW(null);
        trainer?.setGrade(command.grade).catch((error: unknown) => {
          log(`Could not set the gradient: ${describe(error)}`);
        });
      } else {
        setErgTargetW(command.watts);
        setFeltGrade(null);
        trainer?.setTargetPower(command.watts).catch((error: unknown) => {
          log(`Could not set the target power: ${describe(error)}`);
        });
      }
    },
    [trainer, log],
  );

  const reportFinish = useCallback(() => {
    if (finishedReported.current || !startedAt.current) return;
    finishedReported.current = true;
    // Leave ERG and level the road, so the trainer is easy to pedal after the ride.
    send({ kind: 'grade', grade: 0 });
    const finished: FinishedRide = {
      routeId: setup.route?.id ?? null,
      routeName: name,
      track: setup.route?.track ?? null,
      startedAt: startedAt.current,
      recording: ride.recording,
      summary: summarizeRide(ride),
    };
    if (setup.workout?.test) finished.test = setup.workout.test;
    onFinished.current(finished);
  }, [ride, setup, name, send]);

  // The clock: advance the engine and the workout by real elapsed time, then tell the trainer.
  useEffect(() => {
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      const movingBefore = ride.state.movingS;
      ride.advance((now - last) / 1000);
      last = now;
      const current = ride.state;

      let targetW: number | null = null;
      if (player) {
        const stepBefore = player.state.segment?.stepIndex;
        // The workout runs on riding time, so it pauses with the ride.
        player.advance(current.movingS - movingBefore);
        const workoutNow = player.state;
        if (workoutNow.segment && workoutNow.segment.stepIndex !== stepBefore) ride.lap();
        targetW = ergRef.current ? workoutNow.targetW : null;
        setWorkoutState(workoutNow);
      }

      if (current.status === 'riding') {
        const command = control.update({
          targetW,
          roadGrade: current.grade,
          timeS: current.elapsedS,
        });
        if (command) send(command);
      }
      setState(current);
      if (current.status === 'finished') reportFinish();
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [ride, player, control, send, reportFinish]);

  // Keep the screen on while the ride screen is open.
  useEffect(() => {
    if (!('wakeLock' in navigator)) return;
    let lock: WakeLockSentinel | null = null;
    let cancelled = false;
    const acquire = () => {
      if (document.visibilityState !== 'visible') return;
      navigator.wakeLock.request('screen').then(
        (sentinel) => {
          if (cancelled) void sentinel.release();
          else lock = sentinel;
        },
        () => {}, // Refused, for example on battery saver; the ride works anyway.
      );
    };
    acquire();
    document.addEventListener('visibilitychange', acquire);
    return () => {
      cancelled = true;
      document.removeEventListener('visibilitychange', acquire);
      void lock?.release();
    };
  }, []);

  const start = useCallback(() => {
    if (ride.state.status !== 'ready') return;
    startedAt.current = new Date();
    ride.start();
    setState(ride.state);
  }, [ride]);

  const togglePause = useCallback(() => {
    if (ride.state.status === 'riding') ride.pause();
    else if (ride.state.status === 'paused') ride.resume();
    setState(ride.state);
  }, [ride]);

  const lap = useCallback(() => ride.lap(), [ride]);

  const finish = useCallback(() => {
    ride.finish();
    setState(ride.state);
    reportFinish();
  }, [ride, reportFinish]);

  const refreshWorkout = useCallback(() => {
    if (!player) return;
    setWorkoutState(player.state);
    setTimeline(player.timeline);
  }, [player]);

  const samples = ride.recording.samples;
  const sampleCount = samples.length;
  // Recomputed once per recorded second, not on every tick.
  const actualW = useMemo(
    () => samples.slice(0, sampleCount).map((s) => s.powerW),
    [samples, sampleCount],
  );

  const workout: WorkoutSession | null =
    player && workoutState
      ? {
          state: workoutState,
          timeline,
          actualW,
          erg,
          ergAvailable,
          toggleErg: () => setErg((on) => ergAvailable && !on),
          skip: () => {
            player.skip();
            refreshWorkout();
          },
          extend: (seconds) => {
            player.extend(seconds);
            refreshWorkout();
          },
          adjustBias: (delta) => {
            player.setBias(Math.round((player.bias + delta) * 100) / 100);
            refreshWorkout();
          },
        }
      : null;

  return { name, state, feltGrade, ergTargetW, workout, start, togglePause, lap, finish };
}
