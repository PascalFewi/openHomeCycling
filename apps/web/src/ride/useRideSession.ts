import {
  type Course,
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
import {
  buildProfile,
  type FreeRide,
  type Junction,
  PLAN_AHEAD_M,
  type PreparedRoute,
  type RoadNetwork,
  type TurnOption,
} from '@ohc/geo';
import { type Messages, useI18n } from '../i18n/index.tsx';
import { planAhead } from '../roads/riding.ts';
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
/** After the road ahead could not be loaded, wait this long before trying again. */
const RETRY_ROADS_MS = 5000;

/** The course used when a workout is ridden without a route: 10 km of flat road, looped. */
const FLAT_ROAD = createCourse(
  [
    { distanceM: 0, elevationM: 400 },
    { distanceM: 10_000, elevationM: 400 },
  ],
  'Flat road',
);

/** A free ride: the path, planned ahead, through the road dataset. */
export interface FreeRideSetup {
  path: FreeRide;
  network: RoadNetwork;
  /** For example "Free ride from Klausenstrasse, Linthal". */
  name: string;
  attribution: string[];
}

/**
 * What to ride: a route, a free ride, a workout, or a workout on either. Without a route or a
 * free ride the ride is on a flat road.
 */
export interface RideSetup {
  route: PreparedRoute | null;
  workout: Workout | null;
  freeRide?: FreeRideSetup | null;
}

export function rideName(setup: RideSetup, t: Messages): string {
  const { route, workout } = setup;
  const free = setup.freeRide;
  if (workout && free) return t.ride.nameOnFreeRide(workout.name);
  if (free) return free.name;
  if (workout && route) return t.ride.nameOnRoute(workout.name, route.name);
  return workout?.name ?? route?.name ?? t.home.flatRoad;
}

/** The engine's course for a free ride: the path's heights, smoothed like a route's. */
function freeRideCourse(path: FreeRide, name: string): Course {
  const raw = path.profile();
  const smoothed = buildProfile(
    raw.map((p) => p.distanceM),
    raw.map((p) => p.elevationM),
  );
  return createCourse(smoothed, name);
}

export interface FreeRideSession {
  path: FreeRide;
  /** The next junction the rider can decide, or null if none is planned yet. */
  junction: Junction | null;
  /** Take another road at the next junction. */
  choose: (option: TurnOption) => void;
  /** Changes whenever the planned path changes. */
  version: number;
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
  /** The course the engine rides: heights by distance. */
  course: Course;
  freeRide: FreeRideSession | null;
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
  const { t } = useI18n();
  const name = rideName(setup, t);
  const free = setup.freeRide ?? null;

  const [ride] = useState(
    () =>
      new Ride({
        course: free
          ? freeRideCourse(free.path, name)
          : setup.route
            ? createCourse(setup.route.profile, setup.route.name)
            : FLAT_ROAD,
        rider: {
          ...DEFAULT_BIKE,
          riderMassKg: settings.riderMassKg,
          bikeMassKg: settings.bikeMassKg,
        },
        maxCatchUpS: MAX_CATCH_UP_S,
        // A free ride never ends by itself; the road ahead is planned as the rider goes.
        openEnded: free !== null,
        // A workout runs on time, so the route starts over if it is too short.
        loop: free === null && (setup.workout !== null || setup.route === null),
      }),
  );

  // Free riding: keep the road planned ahead of the rider, and follow the rider's turns.
  const [freeVersion, setFreeVersion] = useState(0);
  const [junction, setJunction] = useState<Junction | null>(() =>
    free ? free.path.nextJunction(0) : null,
  );
  const planning = useRef(false);
  const planAgain = useRef(false);
  const retryAt = useRef(0);
  const replan = useCallback(async () => {
    if (!free) return;
    if (planning.current) {
      planAgain.current = true;
      return;
    }
    if (performance.now() < retryAt.current) return;
    planning.current = true;
    try {
      do {
        planAgain.current = false;
        await planAhead(free.network, free.path, ride.state.distanceM + PLAN_AHEAD_M);
        ride.setCourse(freeRideCourse(free.path, name));
        setFreeVersion((v) => v + 1);
      } while (planAgain.current);
    } catch (error) {
      retryAt.current = performance.now() + RETRY_ROADS_MS;
      log(
        `Could not load the road ahead: ${error instanceof Error ? error.message : String(error)}`,
      );
    } finally {
      planning.current = false;
    }
  }, [free, ride, name, log]);
  const choose = useCallback(
    (option: TurnOption) => {
      if (free?.path.choose(ride.state.distanceM, option)) {
        // The junction's roads are loaded, so the chosen road is added at once; the rest of
        // the road ahead may need tiles and follows in the background.
        // The junction can be close, so the engine gets the new road right away.
        free.path.plan(ride.state.distanceM + PLAN_AHEAD_M);
        ride.setCourse(freeRideCourse(free.path, name));
        setFreeVersion((v) => v + 1);
        setJunction(free.path.nextJunction(ride.state.distanceM));
        void replan();
      }
    },
    [free, ride, name, replan],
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
      routeId: free ? 'free-ride' : (setup.route?.id ?? null),
      routeName: name,
      track: free ? free.path.track(ride.state.distanceM) : (setup.route?.track ?? null),
      startedAt: startedAt.current,
      recording: ride.recording,
      summary: summarizeRide(ride),
    };
    if (setup.workout?.test) finished.test = setup.workout.test;
    onFinished.current(finished);
  }, [ride, setup, free, name, send]);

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
      if (free) {
        if (current.distanceM + PLAN_AHEAD_M / 2 > free.path.plannedM) void replan();
        setJunction(free.path.nextJunction(current.distanceM));
      }
      setState(current);
      if (current.status === 'finished') reportFinish();
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [ride, player, control, send, reportFinish, free, replan]);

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

  const freeRide: FreeRideSession | null = free
    ? { path: free.path, junction, choose, version: freeVersion }
    : null;

  return {
    name,
    state,
    course: ride.course,
    freeRide,
    feltGrade,
    ergTargetW,
    workout,
    start,
    togglePause,
    lap,
    finish,
  };
}
