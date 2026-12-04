import { type Course, elevationAt, type Workout, type WorkoutSegment } from '@ohc/core';
import { lv95ToWgs84, positionAt, type Track, type TurnOption, wgs84ToLv95 } from '@ohc/geo';
import { useEffect, useMemo, useState } from 'react';
import { ElevationProfile } from '../components/ElevationProfile.tsx';
import { Reading } from '../components/devices.tsx';
import { WorkoutGraph } from '../components/WorkoutGraph.tsx';
import type { TrainerSession } from '../devices/useTrainer.ts';
import { clock } from '../format.ts';
import { type Messages, useI18n } from '../i18n/index.tsx';
import type { ChaseRoad } from '../map/chase-camera.ts';
import { RideView3D } from '../map/RideView3D.tsx';
import { SwissMap } from '../map/SwissMap.tsx';
import { type RideViewKind, useRideView } from '../ride/view.ts';
import type { FinishedRide } from '../ride/export.ts';
import {
  type FreeRideSession,
  type RideSession,
  type RideSetup,
  useRideSession,
  type WorkoutSession,
} from '../ride/useRideSession.ts';
import { roadName } from '../roads/riding.ts';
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
  const { t, f } = useI18n();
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

  const [view, setView] = useRideView();
  const hasMap = route !== null || ride.freeRide !== null;
  useRideKeys(ride, hasMap ? () => setView(view === '3d' ? 'map' : '3d') : null);

  const statusText =
    state.status === 'ready'
      ? t.ride.ready
      : state.status === 'paused'
        ? state.pauseReason === 'auto'
          ? t.ride.autoPaused
          : t.ride.paused
        : state.status === 'finished'
          ? t.ride.finished
          : t.ride.riding;
  const loops = !setup.freeRide && (setup.workout !== null || route === null);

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
          {t.ride.reconnecting}
        </p>
      )}
      {!session.trainer && (
        <p className="notice" role="alert">
          {t.ride.noTrainer}{' '}
          <button type="button" className="link" onClick={props.onCancel}>
            {t.ride.goBack}
          </button>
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
        <Reading
          label={t.ride.power}
          unit="W"
          testId="hud-power"
          value={session.measurement?.powerW}
        />
        <Reading
          label={t.ride.speed}
          unit={f.speedUnit}
          testId="hud-speed"
          value={f.speed(state.speedMps)}
        />
        <Reading
          label={t.ride.gradient}
          unit="%"
          testId="hud-grade"
          value={f.percent(state.grade)}
        />
        {ride.ergTargetW !== null ? (
          <Reading label={t.ride.trainerHolds} unit="W" testId="hud-erg" value={ride.ergTargetW} />
        ) : (
          <Reading
            label={t.ride.trainerGradient}
            unit="%"
            testId="hud-felt-grade"
            value={ride.feltGrade === null ? null : f.percent(ride.feltGrade)}
          />
        )}
        <Reading
          label={t.ride.cadence}
          unit={t.units.rpm}
          testId="hud-cadence"
          value={state.cadenceRpm}
        />
        <Reading
          label={t.ride.heartRate}
          unit={
            state.heartRateBpm !== null && props.settings.maxHeartRateBpm
              ? `${t.units.bpm} · ${t.ride.ofMax(f.percent(state.heartRateBpm / props.settings.maxHeartRateBpm, 0))}`
              : t.units.bpm
          }
          value={state.heartRateBpm}
        />
        <Reading
          label={t.ride.distance}
          unit={f.distanceUnit}
          testId="hud-distance"
          value={f.distance(state.distanceM, 2)}
        />
        {!loops && route && (
          <Reading
            label={t.ride.toGo}
            unit={f.distanceUnit}
            value={f.distance(Math.max(0, route.lengthM - state.distanceM), 2)}
          />
        )}
        {loops && route && <Reading label={t.ride.laps} unit="" value={state.courseLaps} />}
        <Reading label={t.ride.time} unit="" testId="hud-time" value={clock(state.movingS)} />
        <Reading label={t.ride.climbed} unit={f.heightUnit} value={f.height(state.ascentM)} />
      </dl>

      {ride.freeRide && <TurnPanel free={ride.freeRide} distanceM={state.distanceM} />}

      {route && (
        <>
          <ElevationProfile profile={route.profile} distanceM={state.positionM} />
          <ViewSwitch view={view} onChange={setView} />
          <RouteRideMap
            track={route.track}
            course={ride.course}
            distanceM={state.positionM}
            speedMps={state.status === 'riding' ? state.speedMps : 0}
            view={view}
          />
        </>
      )}
      {ride.freeRide && (
        <>
          <ElevationProfile
            profile={profileWindow(ride.course.points, state.distanceM)}
            distanceM={Math.min(state.distanceM, PROFILE_BEHIND_M)}
          />
          <ViewSwitch view={view} onChange={setView} />
          <FreeRideMap
            free={ride.freeRide}
            course={ride.course}
            distanceM={state.distanceM}
            speedMps={state.status === 'riding' ? state.speedMps : 0}
            view={view}
          />
        </>
      )}

      <div className="ride-controls">
        {state.status === 'ready' ? (
          <>
            <button type="button" className="primary" onClick={ride.start}>
              {t.ride.start}
            </button>
            <button type="button" onClick={props.onCancel}>
              {t.common.back}
            </button>
          </>
        ) : (
          <>
            <button type="button" onClick={ride.togglePause} disabled={state.status === 'finished'}>
              {state.status === 'paused' ? t.ride.resume : t.ride.pause}
            </button>
            <button type="button" onClick={ride.lap} disabled={state.status !== 'riding'}>
              {t.ride.lap}
            </button>
            {confirmFinish ? (
              <>
                <button type="button" className="primary" onClick={ride.finish}>
                  {t.ride.confirmFinish}
                </button>
                <button type="button" onClick={() => setConfirmFinish(false)}>
                  {t.ride.keepRiding}
                </button>
              </>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmFinish(true)}
                disabled={state.status === 'finished'}
              >
                {t.ride.finish}
              </button>
            )}
          </>
        )}
        <p className="meta">
          {t.ride.keys}
          {hasMap && ` · ${t.ride.keyView}`}
          {ride.freeRide && ` · ${t.ride.keyTurns}`}
          {workout && ` · ${t.ride.keyWorkout}`}
        </p>
      </div>

      {route && <p className="attribution">{route.attribution.join(' · ')}</p>}
      {setup.freeRide && <p className="attribution">{setup.freeRide.attribution.join(' · ')}</p>}
    </main>
  );
}

/** Metres of road behind the rider shown on a free ride's elevation profile. */
const PROFILE_BEHIND_M = 500;

/** The part of a long course around the rider, with distances counted from its start. */
function profileWindow(
  points: readonly { distanceM: number; elevationM: number }[],
  distanceM: number,
): { distanceM: number; elevationM: number }[] {
  const from = Math.max(0, distanceM - PROFILE_BEHIND_M);
  const inside = points.filter((p) => p.distanceM >= from);
  const before = points.filter((p) => p.distanceM < from).at(-1);
  const window = before ? [before, ...inside] : inside;
  const shifted = window.map((p) => ({
    distanceM: Math.max(0, p.distanceM - from),
    elevationM: p.elevationM,
  }));
  return shifted.length >= 2 ? shifted : [...shifted, { ...shifted[0]!, distanceM: 1 }];
}

function RouteRideMap(props: {
  track: Track;
  course: Course;
  distanceM: number;
  speedMps: number;
  view: RideViewKind;
}) {
  const { t } = useI18n();
  const { track, course } = props;
  const line = useMemo(() => track.points.map(({ lat, lon }) => ({ lat, lon })), [track]);
  const road = useMemo<ChaseRoad>(
    () => ({
      at: (d) => {
        const { lat, lon } = positionAt(track, d);
        return wgs84ToLv95(lat, lon);
      },
      heightAt: (d) => elevationAt(course, d),
    }),
    [track, course],
  );
  if (props.view === '3d') {
    return (
      <RideView3D line={line} road={road} distanceM={props.distanceM} speedMps={props.speedMps} />
    );
  }
  return (
    <SwissMap line={line} position={positionAt(track, props.distanceM)} label={t.ride.routeMap} />
  );
}

function FreeRideMap(props: {
  free: FreeRideSession;
  course: Course;
  distanceM: number;
  speedMps: number;
  view: RideViewKind;
}) {
  const { t } = useI18n();
  const { path, version } = props.free;
  const { course } = props;
  // The road from 1 km back to the end of what is planned; redrawn when the plan changes.
  const from = Math.floor(props.distanceM / 500) * 500 - 1000;
  // `path` changes inside without becoming a new object; `version` counts those changes.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const line = useMemo(() => path.line(from, path.plannedM), [path, version, from]);
  const road = useMemo<ChaseRoad>(
    () => ({
      at: (d) => path.positionAt(Math.max(0, Math.min(path.plannedM, d))),
      heightAt: (d) => elevationAt(course, d),
    }),
    [path, course],
  );
  if (props.view === '3d') {
    return (
      <RideView3D line={line} road={road} distanceM={props.distanceM} speedMps={props.speedMps} />
    );
  }
  const at = path.positionAt(props.distanceM);
  const position = { ...lv95ToWgs84(at.e, at.n), bearingDeg: at.bearingDeg };
  return <SwissMap line={line} position={position} label={t.ride.freeRideMap} />;
}

function ViewSwitch(props: { view: RideViewKind; onChange: (view: RideViewKind) => void }) {
  const { t } = useI18n();
  return (
    <div className="view-switch" role="group" aria-label={t.ride.view}>
      <button
        type="button"
        aria-pressed={props.view === 'map'}
        onClick={() => props.onChange('map')}
      >
        {t.ride.viewMap}
      </button>
      <button type="button" aria-pressed={props.view === '3d'} onClick={() => props.onChange('3d')}>
        {t.ride.view3d}
      </button>
    </div>
  );
}

/** An arrow for a turn of `turnDeg` degrees (negative is left). */
function turnArrow(option: TurnOption): string {
  if (option.uTurn) return '↶';
  const t = option.turnDeg;
  if (t < -120) return '↙';
  if (t < -30) return '←';
  if (t < -10) return '↖';
  if (t <= 10) return '↑';
  if (t <= 30) return '↗';
  if (t <= 120) return '→';
  return '↘';
}

function turnWords(option: TurnOption, { turns }: Messages['ride']): string {
  if (option.uTurn) return turns.round;
  const left = option.turnDeg < 0;
  const t = Math.abs(option.turnDeg);
  if (t <= 20) return turns.straight;
  if (t <= 60) return left ? turns.bearLeft : turns.bearRight;
  if (t <= 120) return left ? turns.left : turns.right;
  return left ? turns.sharpLeft : turns.sharpRight;
}

function TurnPanel(props: { free: FreeRideSession; distanceM: number }) {
  const { t, f } = useI18n();
  const { junction, choose, path } = props.free;
  const aheadM = path.plannedM - props.distanceM;
  if (!junction) {
    return (
      <section className="turns" aria-label={t.ride.nextJunction}>
        <p className="meta">
          {aheadM > 500 ? t.ride.noJunction(f.ahead(aheadM)) : t.ride.loadingRoads}
        </p>
      </section>
    );
  }
  const toGo = Math.max(0, junction.atM - props.distanceM);
  const deadEnd = junction.options.length === 1 && junction.selected.uTurn;
  return (
    <section className="turns" aria-label={t.ride.nextJunction}>
      <p className="turns-distance" data-testid="junction-distance">
        {deadEnd ? t.ride.roadEndsIn(f.ahead(toGo)) : t.ride.junctionIn(f.ahead(toGo))}
      </p>
      <div className="turn-options" role="group" aria-label={t.ride.whichWay}>
        {junction.options.map((option) => {
          const selected = option === junction.selected;
          return (
            <button
              key={`${option.edge.id}-${option.forward}`}
              type="button"
              className={selected ? 'turn-option selected' : 'turn-option'}
              aria-pressed={selected}
              aria-label={t.ride.onto(turnWords(option, t.ride), roadName(option, t))}
              onClick={() => choose(option)}
            >
              <span className="turn-arrow" aria-hidden="true">
                {turnArrow(option)}
              </span>
              <span>
                {turnWords(option, t.ride)}
                <span className="turn-road">
                  {roadName(option, t)}
                  {option.surface === 'gravel' && ` · ${t.map.gravel}`}
                  {option.surface === 'unpaved' && ` · ${t.map.unpaved}`}
                </span>
              </span>
            </button>
          );
        })}
      </div>
    </section>
  );
}

/** Arrow keys pick the road at the next junction: the next one to the left or right, or straight on. */
function pickByKey(free: FreeRideSession, code: string): void {
  const junction = free.junction;
  if (!junction) return;
  const { options, selected } = junction;
  const index = options.indexOf(selected);
  let next: TurnOption | undefined;
  if (code === 'ArrowLeft') next = options[Math.max(0, index - 1)];
  else if (code === 'ArrowRight') next = options[Math.min(options.length - 1, index + 1)];
  else if (code === 'ArrowUp') {
    next = options.reduce((best, o) => (Math.abs(o.turnDeg) < Math.abs(best.turnDeg) ? o : best));
  }
  if (next && next !== selected) free.choose(next);
}

function useRideKeys(ride: RideSession, switchView: (() => void) | null) {
  const { state, workout, freeRide } = ride;
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.target instanceof HTMLInputElement || event.repeat) return;
      if (freeRide && ['ArrowLeft', 'ArrowRight', 'ArrowUp'].includes(event.code)) {
        event.preventDefault();
        pickByKey(freeRide, event.code);
      } else if (event.code === 'Space') {
        event.preventDefault();
        if (state.status === 'ready') ride.start();
        else ride.togglePause();
      } else if (event.code === 'KeyL') {
        ride.lap();
      } else if (event.code === 'KeyV') {
        switchView?.();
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
  }, [ride, state.status, workout, freeRide, switchView]);
}

/** What the current part of the workout is called. */
export function segmentLabel(workout: Workout, segment: WorkoutSegment, t: Messages): string {
  const step = workout.steps[segment.stepIndex];
  const counted = (part: string) =>
    step?.type === 'intervals'
      ? t.ride.repetition(part, segment.repetition ?? 1, step.repeat)
      : part;
  switch (segment.kind) {
    case 'warmup':
      return t.builder.warmup;
    case 'cooldown':
      return t.builder.cooldown;
    case 'on':
      return counted(t.ride.interval);
    case 'off':
      return counted(t.ride.recovery);
    case 'free':
      return t.builder.stepNames.free;
    case 'maxEffort':
      return t.builder.allOut;
    case 'ramp':
      return t.builder.ramp;
    case 'steady':
      return t.builder.stepNames.steady;
  }
}

function WorkoutPanel(props: {
  workout: Workout;
  session: WorkoutSession;
  powerW: number | null;
  cadenceRpm: number | null;
  ftpW: number;
}) {
  const { t } = useI18n();
  const { workout, session } = props;
  const { state } = session;
  const segment = state.segment;
  const target = state.targetW;
  const off = target !== null && props.powerW !== null ? Math.round(props.powerW - target) : null;

  return (
    <section className="workout-panel" aria-label={t.ride.workoutPanel}>
      {state.cue && (
        <p className="cue" role="status" data-testid="workout-cue">
          {state.cue}
        </p>
      )}
      <div className="workout-now">
        <div>
          <p className="workout-part" data-testid="workout-part">
            {segment ? segmentLabel(workout, segment, t) : t.ride.workoutComplete}
          </p>
          <dl className="readings">
            <Reading
              label={t.ride.target}
              unit={target === null ? '' : 'W'}
              testId="workout-target"
              value={segment ? (target ?? t.ride.targetFree) : null}
            />
            <Reading
              label={t.ride.remaining}
              unit=""
              testId="workout-remaining"
              value={segment ? clock(Math.ceil(state.segmentRemainingS)) : null}
            />
            <Reading
              label={t.ride.next}
              unit={state.nextTargetW === null ? '' : 'W'}
              value={state.next ? (state.nextTargetW ?? t.ride.targetFree) : null}
            />
            {state.cadenceRpm !== null && (
              <Reading label={t.ride.cadenceTarget} unit={t.units.rpm} value={state.cadenceRpm} />
            )}
          </dl>
          {off !== null && Math.abs(off) >= 10 && (
            <p className="meta" data-testid="workout-off-target">
              {off > 0 ? t.ride.above(String(off)) : t.ride.below(String(-off))}
            </p>
          )}
        </div>
        <div className="workout-actions">
          <button type="button" onClick={session.skip} disabled={!segment}>
            {t.ride.nextPart}
          </button>
          <button type="button" onClick={() => session.extend(EXTEND_S)} disabled={!segment}>
            +30 s
          </button>
          <span className="bias" aria-label={t.ride.intensity}>
            <button
              type="button"
              onClick={() => session.adjustBias(-BIAS_STEP)}
              aria-label={t.ride.easier}
            >
              −
            </button>
            <output data-testid="workout-bias">{Math.round(state.bias * 100)} %</output>
            <button
              type="button"
              onClick={() => session.adjustBias(BIAS_STEP)}
              aria-label={t.ride.harder}
            >
              +
            </button>
          </span>
          <button
            type="button"
            aria-pressed={session.erg}
            onClick={session.toggleErg}
            disabled={!session.ergAvailable}
            title={session.ergAvailable ? undefined : t.ride.noErg}
          >
            {session.erg ? t.ride.ergOn : t.ride.ergOff}
          </button>
        </div>
      </div>
      <WorkoutGraph
        segments={session.timeline}
        powerUnit={workout.powerUnit}
        ftpW={props.ftpW}
        elapsedS={state.elapsedS}
        actualW={session.actualW}
        label={t.ride.progress(workout.name, clock(state.elapsedS), clock(state.totalS))}
      />
    </section>
  );
}
