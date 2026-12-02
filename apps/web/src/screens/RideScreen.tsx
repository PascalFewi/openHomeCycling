import type { PreparedRoute } from '@ohc/geo';
import { useEffect, useState } from 'react';
import { ElevationProfile } from '../components/ElevationProfile.tsx';
import { Reading } from '../components/devices.tsx';
import type { TrainerSession } from '../devices/useTrainer.ts';
import { clock, km, kmh, percent } from '../format.ts';
import { RouteMap } from '../map/RouteMap.tsx';
import type { FinishedRide } from '../ride/export.ts';
import { useRideSession } from '../ride/useRideSession.ts';
import type { Settings } from '../settings.ts';

export function RideScreen(props: {
  route: PreparedRoute;
  settings: Settings;
  session: TrainerSession;
  heartRateBpm: number | null;
  onFinished: (ride: FinishedRide) => void;
  onCancel: () => void;
  log: (message: string) => void;
}) {
  const { route, session } = props;
  const ride = useRideSession({
    route,
    settings: props.settings,
    trainer: session.trainer,
    heartRateBpm: props.heartRateBpm,
    onFinished: props.onFinished,
    log: props.log,
  });
  const { state } = ride;
  const [confirmFinish, setConfirmFinish] = useState(false);

  // Keyboard: space pauses and resumes, L marks a lap.
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.repeat) return;
      if (event.code === 'Space') {
        event.preventDefault();
        if (state.status === 'ready') ride.start();
        else ride.togglePause();
      } else if (event.code === 'KeyL') {
        ride.lap();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [ride, state.status]);

  const remainingM = Math.max(0, route.lengthM - state.distanceM);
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

  return (
    <main className="ride">
      <header className="ride-header">
        <h1>{route.name}</h1>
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

      <dl className="readings hud">
        <Reading label="Power" unit="W" testId="hud-power" value={session.measurement?.powerW} />
        <Reading label="Speed" unit="km/h" testId="hud-speed" value={kmh(state.speedMps)} />
        <Reading label="Gradient" unit="%" testId="hud-grade" value={percent(state.grade)} />
        <Reading
          label="Trainer gradient"
          unit="%"
          testId="hud-felt-grade"
          value={ride.feltGrade === null ? null : percent(ride.feltGrade)}
        />
        <Reading label="Cadence" unit="rpm" value={state.cadenceRpm} />
        <Reading label="Heart rate" unit="bpm" value={state.heartRateBpm} />
        <Reading label="Distance" unit="km" testId="hud-distance" value={km(state.distanceM, 2)} />
        <Reading label="To go" unit="km" value={km(remainingM, 2)} />
        <Reading label="Time" unit="" testId="hud-time" value={clock(state.movingS)} />
        <Reading label="Climbed" unit="m" value={Math.round(state.ascentM)} />
      </dl>

      <ElevationProfile profile={route.profile} distanceM={state.distanceM} />

      <RouteMap track={route.track} distanceM={state.distanceM} />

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
        <p className="meta">Space: start, pause, resume · L: lap</p>
      </div>

      <p className="attribution">{route.attribution.join(' · ')}</p>
    </main>
  );
}
