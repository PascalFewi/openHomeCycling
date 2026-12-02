import type { Workout, WorkoutSegment } from '@ohc/core';
import { useEffect, useState } from 'react';
import { ElevationProfile } from '../components/ElevationProfile.tsx';
import { Reading } from '../components/devices.tsx';
import { WorkoutGraph } from '../components/WorkoutGraph.tsx';
import type { TrainerSession } from '../devices/useTrainer.ts';
import { clock, km, kmh, percent } from '../format.ts';
import { RouteMap } from '../map/RouteMap.tsx';
import type { FinishedRide } from '../ride/export.ts';
import {
  type RideSession,
  type RideSetup,
  useRideSession,
  type WorkoutSession,
} from '../ride/useRideSession.ts';
import type { Settings } from '../settings.ts';

const EXTEND_S = 30;
const BIAS_STEP = 0.01;

export function RideScreen(props: {
  setup: RideSetup;
  settings: Settings;
  session: TrainerSession;
  heartRateBpm: number | null;
  onFinished: (ride: FinishedRide) => void;
  onCancel: () => void;
  log: (message: string) => void;
}) {
  const { setup, session } = props;
  const { route } = setup;
  const ride = useRideSession({
    setup,
    settings: props.settings,
    trainer: session.trainer,
    heartRateBpm: props.heartRateBpm,
    onFinished: props.onFinished,
    log: props.log,
  });
  const { state, workout } = ride;
  const [confirmFinish, setConfirmFinish] = useState(false);

  useRideKeys(ride);

  const statusText =
    state.status === 'ready'
      ? 'Ready'
      : state.status === 'paused'
        ? state.pauseReason === 'auto'
          ? 'Paused: start pedalling to continue'
          : 'Paused'
        : state.status === 'finished'
          ? 'Finished'
          : 'Riding';
  const loops = setup.workout !== null || route === null;

  return (
    <main className="ride">
      <header className="ride-header">
        <h1>{ride.name}</h1>
        <p className="ride-status" data-testid="ride-status">
          {statusText}
        </p>
      </header>

      {session.connection === 'reconnecting' && (
        <p className="notice" role="alert">
          Trainer connection lost. Reconnecting… The ride pauses until power returns.
        </p>
      )}
      {!session.trainer && (
        <p className="notice" role="alert">
          No trainer connected.{' '}
          <button type="button" className="link" onClick={props.onCancel}>
            Go back
          </button>{' '}
          to connect one.
        </p>
      )}

      {workout && setup.workout && (
        <WorkoutPanel
          workout={setup.workout}
          session={workout}
          powerW={session.measurement?.powerW ?? null}
          cadenceRpm={state.cadenceRpm}
          ftpW={props.settings.ftpW}
        />
      )}

      <dl className="readings hud">
        <Reading label="Power" unit="W" testId="hud-power" value={session.measurement?.powerW} />
        <Reading label="Speed" unit="km/h" testId="hud-speed" value={kmh(state.speedMps)} />
        <Reading label="Gradient" unit="%" testId="hud-grade" value={percent(state.grade)} />
        {ride.ergTargetW !== null ? (
          <Reading label="Trainer holds" unit="W" testId="hud-erg" value={ride.ergTargetW} />
        ) : (
          <Reading
            label="Trainer gradient"
            unit="%"
            testId="hud-felt-grade"
            value={ride.feltGrade === null ? null : percent(ride.feltGrade)}
          />
        )}
        <Reading label="Cadence" unit="rpm" testId="hud-cadence" value={state.cadenceRpm} />
        <Reading
          label="Heart rate"
          unit={
            state.heartRateBpm !== null && props.settings.maxHeartRateBpm
              ? `bpm · ${Math.round((state.heartRateBpm / props.settings.maxHeartRateBpm) * 100)} % of max`
              : 'bpm'
          }
          value={state.heartRateBpm}
        />
        <Reading label="Distance" unit="km" testId="hud-distance" value={km(state.distanceM, 2)} />
        {!loops && route && (
          <Reading
            label="To go"
            unit="km"
            value={km(Math.max(0, route.lengthM - state.distanceM), 2)}
          />
        )}
        {loops && route && <Reading label="Laps of the route" unit="" value={state.courseLaps} />}
        <Reading label="Time" unit="" testId="hud-time" value={clock(state.movingS)} />
        <Reading label="Climbed" unit="m" value={Math.round(state.ascentM)} />
      </dl>

      {route && (
        <>
          <ElevationProfile profile={route.profile} distanceM={state.positionM} />
          <RouteMap track={route.track} distanceM={state.positionM} />
        </>
      )}

      <div className="ride-controls">
        {state.status === 'ready' ? (
          <>
            <button type="button" className="primary" onClick={ride.start}>
              Start
            </button>
            <button type="button" onClick={props.onCancel}>
              Back
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={ride.togglePause} disabled={state.status === 'finished'}>
              {state.status === 'paused' ? 'Resume' : 'Pause'}
            </button>
            <button type="button" onClick={ride.lap} disabled={state.status !== 'riding'}>
              Lap
            </button>
            {confirmFinish ? (
              <>
                <button type="button" className="primary" onClick={ride.finish}>
                  Yes, finish ride
                </button>
                <button type="button" onClick={() => setConfirmFinish(false)}>
                  Keep riding
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmFinish(true)}
                disabled={state.status === 'finished'}
              >
                Finish
              </button>
            )}
          </>
        )}
        <p className="meta">
          Space: start, pause, resume · L: lap
          {workout && ' · N: next part · T: +30 s · E: ERG on/off · + / −: harder or easier'}
        </p>
      </div>

      {route && <p className="attribution">{route.attribution.join(' · ')}</p>}
    </main>
  );
}

function useRideKeys(ride: RideSession) {
  const { state, workout } = ride;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.repeat) return;
      if (event.code === 'Space') {
        event.preventDefault();
        if (state.status === 'ready') ride.start();
        else ride.togglePause();
      } else if (event.code === 'KeyL') {
        ride.lap();
      } else if (workout && state.status !== 'finished') {
        if (event.code === 'KeyN') workout.skip();
        else if (event.code === 'KeyT') workout.extend(EXTEND_S);
        else if (event.code === 'KeyE') workout.toggleErg();
        else if (event.key === '+' || event.key === '=') workout.adjustBias(BIAS_STEP);
        else if (event.key === '-') workout.adjustBias(-BIAS_STEP);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ride, state.status, workout]);
}

/** What the current part of the workout is called. */
export function segmentLabel(workout: Workout, segment: WorkoutSegment): string {
  const step = workout.steps[segment.stepIndex];
  const of = step?.type === 'intervals' ? ` ${segment.repetition} of ${step.repeat}` : '';
  switch (segment.kind) {
    case 'warmup':
      return 'Warm-up';
    case 'cooldown':
      return 'Cool-down';
    case 'on':
      return `Interval${of}`;
    case 'off':
      return `Recovery${of}`;
    case 'free':
      return 'Free ride';
    case 'maxEffort':
      return 'All-out effort';
    case 'ramp':
      return 'Ramp';
    case 'steady':
      return 'Steady';
  }
}

function WorkoutPanel(props: {
  workout: Workout;
  session: WorkoutSession;
  powerW: number | null;
  cadenceRpm: number | null;
  ftpW: number;
}) {
  const { workout, session } = props;
  const { state } = session;
  const segment = state.segment;
  const target = state.targetW;
  const off = target !== null && props.powerW !== null ? Math.round(props.powerW - target) : null;

  return (
    <section className="workout-panel" aria-label="Workout">
      {state.cue && (
        <p className="cue" role="status" data-testid="workout-cue">
          {state.cue}
        </p>
      )}
      <div className="workout-now">
        <div>
          <p className="workout-part" data-testid="workout-part">
            {segment ? segmentLabel(workout, segment) : 'Workout complete. Keep riding, or finish.'}
          </p>
          <dl className="readings">
            <Reading
              label="Target"
              unit={target === null ? '' : 'W'}
              testId="workout-target"
              value={segment ? (target ?? 'Free') : null}
            />
            <Reading
              label="Remaining in part"
              unit=""
              testId="workout-remaining"
              value={segment ? clock(Math.ceil(state.segmentRemainingS)) : null}
            />
            <Reading
              label="Next"
              unit={state.nextTargetW === null ? '' : 'W'}
              value={state.next ? (state.nextTargetW ?? 'Free') : null}
            />
            {state.cadenceRpm !== null && (
              <Reading label="Cadence target" unit="rpm" value={state.cadenceRpm} />
            )}
          </dl>
          {off !== null && Math.abs(off) >= 10 && (
            <p className="meta" data-testid="workout-off-target">
              {off > 0 ? `${off} W above target` : `${-off} W below target`}
            </p>
          )}
        </div>
        <div className="workout-actions">
          <button type="button" onClick={session.skip} disabled={!segment}>
            Next part
          </button>
          <button type="button" onClick={() => session.extend(EXTEND_S)} disabled={!segment}>
            +30 s
          </button>
          <span className="bias" aria-label="Intensity">
            <button
              type="button"
              onClick={() => session.adjustBias(-BIAS_STEP)}
              aria-label="Easier"
            >
              −
            </button>
            <output data-testid="workout-bias">{Math.round(state.bias * 100)} %</output>
            <button type="button" onClick={() => session.adjustBias(BIAS_STEP)} aria-label="Harder">
              +
            </button>
          </span>
          <button
            type="button"
            aria-pressed={session.erg}
            onClick={session.toggleErg}
            disabled={!session.ergAvailable}
            title={session.ergAvailable ? undefined : 'This trainer cannot hold a target power'}
          >
            ERG {session.erg ? 'on' : 'off'}
          </button>
        </div>
      </div>
      <WorkoutGraph
        segments={session.timeline}
        powerUnit={workout.powerUnit}
        ftpW={props.ftpW}
        elapsedS={state.elapsedS}
        actualW={session.actualW}
        label={`${workout.name}: ${clock(state.elapsedS)} of ${clock(state.totalS)}`}
      />
    </section>
  );
}
