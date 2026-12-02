import FitParser from 'fit-file-parser';
import { describe, expect, test } from 'vitest';
import { encodeFitActivity, type FitActivity, fitCrc, fitTime } from './fit.ts';

const start = new Date('2026-12-02T18:00:00Z');
const at = (seconds: number) => new Date(start.getTime() + seconds * 1000);

/** A ten-minute ride with a one-minute pause in the middle. */
function sampleActivity(): FitActivity {
  const records = [];
  for (let s = 1; s <= 600; s++) {
    if (s > 300 && s <= 360) continue; // paused
    const moving = s <= 300 ? s : s - 60;
    records.push({
      time: at(s),
      lat: 46.9178 - moving * 0.00001,
      lon: 9.0055 - moving * 0.00002,
      altitudeM: 662 + moving * 0.3,
      distanceM: moving * 5,
      speedMps: 5,
      powerW: 200 + (s % 10),
      heartRateBpm: 140,
      cadenceRpm: 85,
    });
  }
  return {
    records,
    timerEvents: [
      { time: start, type: 'start' },
      { time: at(300), type: 'stop' },
      { time: at(360), type: 'start' },
      { time: at(600), type: 'stop' },
    ],
    summary: {
      startTime: start,
      endTime: at(600),
      elapsedS: 600,
      timerS: 540,
      distanceM: 2700,
      ascentM: 162,
      avgSpeedMps: 5,
      maxSpeedMps: 5,
      avgPowerW: 204,
      maxPowerW: 209,
      avgHeartRateBpm: 140,
      maxHeartRateBpm: 140,
      avgCadenceRpm: 85,
      maxCadenceRpm: 85,
    },
  };
}

interface Decoded {
  file_ids: { type: string; manufacturer: string }[];
  records: Record<string, number>[];
  events: { event: string; event_type: string }[];
  laps: Record<string, unknown>[];
  sessions: Record<string, unknown>[];
  activity: Record<string, unknown>;
}

/** Decode with an independent FIT parser, failing on any CRC or structure error. */
async function decode(bytes: Uint8Array): Promise<Decoded> {
  const parser = new FitParser({
    force: false,
    mode: 'list',
    speedUnit: 'm/s',
    lengthUnit: 'm',
    elapsedRecordField: false,
  });
  return (await parser.parseAsync(bytes.buffer as ArrayBuffer)) as unknown as Decoded;
}

describe('fitCrc', () => {
  test('matches the check value of the FIT CRC (CRC-16/ARC)', () => {
    expect(fitCrc(Uint8Array.from('123456789', (c) => c.charCodeAt(0)))).toBe(0xbb3d);
  });
});

describe('fitTime', () => {
  test('counts seconds from 1989-12-31', () => {
    expect(fitTime(new Date('1989-12-31T00:00:00Z'))).toBe(0);
    expect(fitTime(new Date('1990-01-01T00:00:00Z'))).toBe(86_400);
  });
});

describe('encodeFitActivity', () => {
  const bytes = encodeFitActivity(sampleActivity());

  test('has a valid header and a file CRC that checks out', () => {
    const view = new DataView(bytes.buffer);
    expect(view.getUint8(0)).toBe(14);
    expect(String.fromCharCode(...bytes.subarray(8, 12))).toBe('.FIT');
    expect(view.getUint32(4, true)).toBe(bytes.length - 16);
    expect(fitCrc(bytes.subarray(0, 12))).toBe(view.getUint16(12, true));
    // Running the CRC over data plus its own CRC gives zero.
    expect(fitCrc(bytes)).toBe(0);
  });

  test('decodes with an independent parser', async () => {
    const decoded = await decode(bytes);
    expect(decoded.file_ids[0]).toMatchObject({ type: 'activity', manufacturer: 'development' });

    expect(decoded.records).toHaveLength(540);
    const first = decoded.records[0]!;
    expect(first.power).toBe(201);
    expect(first.heart_rate).toBe(140);
    expect(first.cadence).toBe(85);
    expect(first.distance).toBeCloseTo(5, 2);
    expect(first.speed).toBeCloseTo(5, 3);
    expect(first.altitude).toBeCloseTo(662.3, 0);
    expect(first.position_lat).toBeCloseTo(46.91779, 5);
    expect(first.position_long).toBeCloseTo(9.00548, 5);

    expect(decoded.events.map((e) => `${e.event}:${e.event_type}`)).toEqual([
      'timer:start',
      'timer:stop_all',
      'timer:start',
      'timer:stop_all',
    ]);

    expect(decoded.laps).toHaveLength(1);
    expect(decoded.sessions).toHaveLength(1);
    const session = decoded.sessions[0]!;
    expect(session).toMatchObject({
      sport: 'cycling',
      sub_sport: 'virtual_activity',
      total_elapsed_time: 600,
      total_timer_time: 540,
      avg_power: 204,
      max_power: 209,
      total_ascent: 162,
      num_laps: 1,
    });
    expect(session.total_distance).toBeCloseTo(2700, 1);
    expect(decoded.activity).toMatchObject({ num_sessions: 1, total_timer_time: 540 });
  });

  test('writes events in time order between the records', async () => {
    const decoded = (await new FitParser({ force: false, mode: 'list' }).parseAsync(
      bytes.buffer as ArrayBuffer,
    )) as unknown as { records: { timestamp: Date }[]; events: { timestamp: Date }[] };
    const pauseAt = decoded.events[1]!.timestamp.getTime();
    const resumeAt = decoded.events[2]!.timestamp.getTime();
    expect(
      decoded.records.some(
        (r) => r.timestamp.getTime() > pauseAt && r.timestamp.getTime() <= resumeAt,
      ),
    ).toBe(false);
  });

  test('keeps one record per second and leaves missing sensors out', async () => {
    const activity = sampleActivity();
    const records = [
      { time: at(1), distanceM: 5, speedMps: 5 },
      { time: new Date(at(1).getTime() + 400), distanceM: 7, speedMps: 5 },
      { time: at(2), distanceM: 10, speedMps: 5, powerW: null, heartRateBpm: null },
    ];
    const decoded = await decode(encodeFitActivity({ ...activity, records }));
    expect(decoded.records).toHaveLength(2);
    expect(decoded.records[0]).not.toHaveProperty('power');
    expect(decoded.records[0]).not.toHaveProperty('heart_rate');
    expect(decoded.records[0]).not.toHaveProperty('position_lat');
  });

  test('clamps values that do not fit their field instead of corrupting the file', async () => {
    const activity = sampleActivity();
    const records = [{ time: at(1), distanceM: 5, speedMps: 5, powerW: 1e9, heartRateBpm: -3 }];
    const decoded = await decode(encodeFitActivity({ ...activity, records }));
    expect(decoded.records[0]!.power).toBe(65534);
    expect(decoded.records[0]!.heart_rate).toBe(0);
  });
});
