import type { RideRecording, RideSummary } from '@ohc/core';
import {
  encodeFitActivity,
  type FitActivity,
  type FitTimerEvent,
  type GpxActivityPoint,
  writeGpxActivity,
} from '@ohc/formats';
import { positionAt, type Track } from '@ohc/geo';

export interface FinishedRide {
  routeId: string;
  routeName: string;
  track: Track;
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
      const position = positionAt(ride.track, sample.distanceM);
      return {
        time: timeAt(ride, sample.elapsedS),
        lat: position.lat,
        lon: position.lon,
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

export function toGpx(ride: FinishedRide): string {
  const points: GpxActivityPoint[] = ride.recording.samples.map((sample) => {
    const position = positionAt(ride.track, sample.distanceM);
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
  const slug = ride.routeName
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
  return `openHomeCycling-${date}-${slug || 'ride'}.${extension}`;
}

export function downloadFit(ride: FinishedRide): void {
  download(
    encodeFitActivity(toFitActivity(ride)),
    'application/vnd.ant.fit',
    exportFileName(ride, 'fit'),
  );
}

export function downloadGpx(ride: FinishedRide): void {
  download(toGpx(ride), 'application/gpx+xml', exportFileName(ride, 'gpx'));
}

function download(content: BlobPart, type: string, fileName: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = fileName;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
