import type { RideRecording, RideSummary } from '@ohc/core';
import {
  encodeFitActivity,
  type FitActivity,
  type FitTimerEvent,
  type GpxActivityPoint,
  writeGpxActivity,
} from '@ohc/formats';
import { positionAt, type Track } from '@ohc/geo';
import { download, slug } from '../download.ts';

export interface FinishedRide {
  /** Null for the flat road. */
  routeId: string | null;
  /** What the ride is called: the workout, the route, or both. */
  routeName: string;
  /** Null when the ride had no map, so there are no positions to export. */
  track: Track | null;
  /** Set when the ride was a fitness test whose result can be computed. */
  test?: 'ramp';
  startedAt: Date;
  recording: RideRecording;
  summary: RideSummary;
}

function timeAt(ride: FinishedRide, elapsedS: number): Date {
  return new Date(ride.startedAt.getTime() + elapsedS * 1000);
}

function meanAndMax(values: (number | null)[]): { mean: number | null; max: number | null } {
  const known = values.filter((v): v is number => v !== null);
  if (known.length === 0) return { mean: null, max: null };
  return { mean: known.reduce((a, b) => a + b, 0) / known.length, max: Math.max(...known) };
}

export function toFitActivity(ride: FinishedRide): FitActivity {
  const { samples, events } = ride.recording;
  const timerEvents: FitTimerEvent[] = events.map((event) => ({
    time: timeAt(ride, event.elapsedS),
    type: event.type === 'start' || event.type === 'resume' ? 'start' : 'stop',
  }));
  // Laps are not written as timer events.
  const filtered = timerEvents.filter((_, i) => events[i]!.type !== 'lap');

  const heartRate = meanAndMax(samples.map((s) => s.heartRateBpm));
  const cadence = meanAndMax(samples.map((s) => s.cadenceRpm));
  const endS = events.at(-1)?.elapsedS ?? ride.summary.elapsedS;

  return {
    records: samples.map((sample) => {
      const position = ride.track ? positionAt(ride.track, sample.positionM) : null;
      return {
        time: timeAt(ride, sample.elapsedS),
        lat: position?.lat,
        lon: position?.lon,
        altitudeM: sample.elevationM,
        distanceM: sample.distanceM,
        speedMps: sample.speedMps,
        powerW: sample.powerW,
        heartRateBpm: sample.heartRateBpm,
        cadenceRpm: sample.cadenceRpm,
      };
    }),
    timerEvents: filtered,
    summary: {
      startTime: ride.startedAt,
      endTime: timeAt(ride, endS),
      elapsedS: ride.summary.elapsedS,
      timerS: ride.summary.movingS,
      distanceM: ride.summary.distanceM,
      ascentM: ride.summary.ascentM,
      avgSpeedMps: ride.summary.avgSpeedMps,
      maxSpeedMps: samples.reduce((max, s) => Math.max(max, s.speedMps), 0),
      avgPowerW: ride.summary.avgPowerW,
      maxPowerW: ride.summary.maxPowerW,
      avgHeartRateBpm: heartRate.mean,
      maxHeartRateBpm: heartRate.max,
      avgCadenceRpm: cadence.mean,
      maxCadenceRpm: cadence.max,
    },
  };
}

/** GPX needs positions, so it exists only for rides on a map. */
export function toGpx(ride: FinishedRide & { track: Track }): string {
  const { track } = ride;
  const points: GpxActivityPoint[] = ride.recording.samples.map((sample) => {
    const position = positionAt(track, sample.positionM);
    return {
      time: timeAt(ride, sample.elapsedS),
      lat: position.lat,
      lon: position.lon,
      eleM: sample.elevationM,
      powerW: sample.powerW,
      heartRateBpm: sample.heartRateBpm,
      cadenceRpm: sample.cadenceRpm,
    };
  });
  return writeGpxActivity(ride.routeName, points);
}

export function exportFileName(ride: FinishedRide, extension: 'fit' | 'gpx'): string {
  const date = ride.startedAt.toISOString().slice(0, 16).replace('T', '-').replace(':', '');
  return `openHomeCycling-${date}-${slug(ride.routeName) || 'ride'}.${extension}`;
}

export function downloadFit(ride: FinishedRide): void {
  download(
    encodeFitActivity(toFitActivity(ride)),
    'application/vnd.ant.fit',
    exportFileName(ride, 'fit'),
  );
}

export function downloadGpx(ride: FinishedRide & { track: Track }): void {
  download(toGpx(ride), 'application/gpx+xml', exportFileName(ride, 'gpx'));
}
