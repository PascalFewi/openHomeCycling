import {
  createCourse,
  DEFAULT_BIKE,
  Ride,
  type RideState,
  summarizeRide,
  TrainerGradeController,
} from '@ohc/core';
import type { PreparedRoute } from '@ohc/geo';
import type { Trainer } from '@ohc/trainer';
import { useCallback, useEffect, useRef, useState } from 'react';
import type { Settings } from '../settings.ts';
import type { FinishedRide } from './export.ts';

const TICK_MS = 100;
/**
 * Browsers slow down timers in background tabs, to once a minute after a while. Catching up on
 * up to two minutes keeps the ride clock right when the rider switches to another tab.
 */
const MAX_CATCH_UP_S = 120;

export interface RideSession {
  state: RideState;
  /** The gradient the trainer was last asked for, after difficulty and cap. */
  feltGrade: number | null;
  start: () => void;
  togglePause: () => void;
  lap: () => void;
  finish: () => void;
}

/**
 * Runs one ride: feeds trainer readings into the engine, advances it in real time, and sends
 * the gradient back to the trainer. Calls `onFinished` once when the ride ends.
 */
export function useRideSession(options: {
  route: PreparedRoute;
  settings: Settings;
  trainer: Trainer | null;
  heartRateBpm: number | null;
  onFinished: (ride: FinishedRide) => void;
  log: (message: string) => void;
}): RideSession {
  const { route, settings, trainer, log } = options;

  const [ride] = useState(
    () =>
      new Ride({
        course: createCourse(route.profile, route.name),
        rider: {
          ...DEFAULT_BIKE,
          riderMassKg: settings.riderMassKg,
          bikeMassKg: settings.bikeMassKg,
        },
        maxCatchUpS: MAX_CATCH_UP_S,
      }),
  );
  const [controller] = useState(
    () =>
      new TrainerGradeController({
        difficulty: settings.trainerDifficulty,
        maxGrade: settings.maxTrainerGrade,
      }),
  );
  const [state, setState] = useState<RideState>(() => ride.state);
  const [feltGrade, setFeltGrade] = useState<number | null>(null);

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
    // After a reconnection the trainer has forgotten the gradient; send it again.
    const offConnection = trainer.onConnectionChange((s) => {
      if (s === 'connected') controller.reset();
    });
    return () => {
      off();
      offConnection();
      ride.setInput({ powerW: 0 });
    };
  }, [trainer, ride, controller]);

  const sendGrade = useCallback(
    (grade: number) => {
      setFeltGrade(grade);
      trainer?.setGrade(grade).catch((error: unknown) => {
        log(
          `Could not set the gradient: ${error instanceof Error ? error.message : String(error)}`,
        );
      });
    },
    [trainer, log],
  );

  const reportFinish = useCallback(() => {
    if (finishedReported.current || !startedAt.current) return;
    finishedReported.current = true;
    sendGrade(0);
    onFinished.current({
      routeId: route.id,
      routeName: route.name,
      track: route.track,
      startedAt: startedAt.current,
      recording: ride.recording,
      summary: summarizeRide(ride),
    });
  }, [ride, route, sendGrade]);

  // The clock: advance the engine by real elapsed time and keep the trainer's gradient current.
  useEffect(() => {
    let last = performance.now();
    const timer = setInterval(() => {
      const now = performance.now();
      ride.advance((now - last) / 1000);
      last = now;
      const current = ride.state;
      if (current.status === 'riding') {
        const grade = controller.update(current.grade, current.elapsedS);
        if (grade !== null) sendGrade(grade);
      }
      setState(current);
      if (current.status === 'finished') reportFinish();
    }, TICK_MS);
    return () => clearInterval(timer);
  }, [ride, controller, sendGrade, reportFinish]);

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

  return { state, feltGrade, start, togglePause, lap, finish };
}
