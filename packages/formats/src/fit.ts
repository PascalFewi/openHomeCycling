/**
 * Minimal encoder for FIT activity files, the format training platforms import best.
 *
 * Written from the FIT protocol's public description rather than using Garmin's SDK, whose
 * licence does not allow it to be redistributed in an open-source app. Message and field
 * numbers follow FIT profile 21.223. Only the messages an activity needs are supported:
 * file_id, event, record, lap, session and activity.
 *
 * Layout: 14-byte header, then definition and data messages, then a CRC over everything before
 * it. All values are little-endian.
 */

// ---------------------------------------------------------------------------------------------
// Public interface
// ---------------------------------------------------------------------------------------------

export interface FitRecord {
  time: Date;
  lat?: number;
  lon?: number;
  altitudeM?: number;
  distanceM: number;
  speedMps: number;
  powerW?: number | null;
  heartRateBpm?: number | null;
  cadenceRpm?: number | null;
}

export interface FitTimerEvent {
  time: Date;
  type: 'start' | 'stop';
}

export interface FitSummary {
  startTime: Date;
  endTime: Date;
  /** Wall-clock seconds from start to end, including pauses. */
  elapsedS: number;
  /** Seconds with the timer running. */
  timerS: number;
  distanceM: number;
  ascentM: number;
  avgSpeedMps: number;
  maxSpeedMps: number;
  avgPowerW: number;
  maxPowerW: number;
  avgHeartRateBpm?: number | null;
  maxHeartRateBpm?: number | null;
  avgCadenceRpm?: number | null;
  maxCadenceRpm?: number | null;
}

export interface FitActivity {
  records: readonly FitRecord[];
  /** Timer start and stop events, including the first start and the final stop. */
  timerEvents: readonly FitTimerEvent[];
  summary: FitSummary;
}

/** Encode a ride as a FIT activity file: one session with one lap. */
export function encodeFitActivity(activity: FitActivity): Uint8Array<ArrayBuffer> {
  const { summary } = activity;
  const writer = new FitWriter();
  const start = fitTime(summary.startTime);
  const end = fitTime(summary.endTime);

  writer.write(FILE_ID, {
    type: 4, // activity
    manufacturer: 255, // development
    product: 1,
    serialNumber: 1,
    timeCreated: start,
  });

  // Events and records interleaved in time order, as a device would write them.
  const events = activity.timerEvents.map((event) => ({ at: fitTime(event.time), event }));
  let nextEvent = 0;
  let lastRecordTime = -1;
  const flushEventsUntil = (time: number) => {
    while (nextEvent < events.length && events[nextEvent]!.at <= time) {
      const { at, event } = events[nextEvent++]!;
      writer.write(EVENT, {
        timestamp: at,
        event: 0, // timer
        eventType: event.type === 'start' ? 0 : 4, // start, stop_all
      });
    }
  };

  for (const record of activity.records) {
    const time = fitTime(record.time);
    flushEventsUntil(time);
    // FIT timestamps have one-second resolution; keep one record per second.
    if (time <= lastRecordTime) continue;
    lastRecordTime = time;
    writer.write(RECORD, {
      timestamp: time,
      positionLat: record.lat === undefined ? undefined : semicircles(record.lat),
      positionLong: record.lon === undefined ? undefined : semicircles(record.lon),
      altitude: record.altitudeM === undefined ? undefined : (record.altitudeM + 500) * 5,
      heartRate: record.heartRateBpm ?? undefined,
      cadence: record.cadenceRpm ?? undefined,
      distance: record.distanceM * 100,
      speed: record.speedMps * 1000,
      power: record.powerW ?? undefined,
    });
  }
  flushEventsUntil(Number.POSITIVE_INFINITY);

  const totals = {
    timestamp: end,
    event: 9, // lap
    eventType: 1, // stop
    startTime: start,
    totalElapsedTime: summary.elapsedS * 1000,
    totalTimerTime: summary.timerS * 1000,
    totalDistance: summary.distanceM * 100,
    avgSpeed: summary.avgSpeedMps * 1000,
    maxSpeed: summary.maxSpeedMps * 1000,
    avgHeartRate: summary.avgHeartRateBpm ?? undefined,
    maxHeartRate: summary.maxHeartRateBpm ?? undefined,
    avgCadence: summary.avgCadenceRpm ?? undefined,
    maxCadence: summary.maxCadenceRpm ?? undefined,
    avgPower: summary.avgPowerW,
    maxPower: summary.maxPowerW,
    totalAscent: summary.ascentM,
    sport: 2, // cycling
    subSport: 58, // virtual_activity
  };
  writer.write(LAP, { ...totals, messageIndex: 0, lapTrigger: 7 /* session_end */ });
  writer.write(SESSION, {
    ...totals,
    event: 8, // session
    messageIndex: 0,
    firstLapIndex: 0,
    numLaps: 1,
    trigger: 0, // activity_end
  });
  const utcOffsetS = -summary.endTime.getTimezoneOffset() * 60;
  writer.write(ACTIVITY, {
    timestamp: end,
    totalTimerTime: summary.timerS * 1000,
    numSessions: 1,
    type: 0, // manual
    event: 26, // activity
    eventType: 1, // stop
    localTimestamp: end + utcOffsetS,
  });

  return writer.finish();
}

// ---------------------------------------------------------------------------------------------
// Protocol details
// ---------------------------------------------------------------------------------------------

/** FIT time is seconds since 1989-12-31T00:00:00Z. */
const FIT_EPOCH_MS = Date.UTC(1989, 11, 31);

export function fitTime(date: Date): number {
  return Math.floor((date.getTime() - FIT_EPOCH_MS) / 1000);
}

function semicircles(degrees: number): number {
  return Math.round((degrees * 2 ** 31) / 180);
}

type BaseType = 'enum' | 'uint8' | 'uint16' | 'uint32' | 'uint32z' | 'sint32';

const BASE_TYPES: Record<BaseType, { id: number; size: number; invalid: number }> = {
  enum: { id: 0x00, size: 1, invalid: 0xff },
  uint8: { id: 0x02, size: 1, invalid: 0xff },
  uint16: { id: 0x84, size: 2, invalid: 0xffff },
  uint32: { id: 0x86, size: 4, invalid: 0xffffffff },
  uint32z: { id: 0x8c, size: 4, invalid: 0x00000000 },
  sint32: { id: 0x85, size: 4, invalid: 0x7fffffff },
};

interface FieldDef {
  name: string;
  num: number;
  type: BaseType;
}

interface MessageDef {
  globalNum: number;
  fields: FieldDef[];
}

const field = (name: string, num: number, type: BaseType): FieldDef => ({ name, num, type });

const FILE_ID: MessageDef = {
  globalNum: 0,
  fields: [
    field('type', 0, 'enum'),
    field('manufacturer', 1, 'uint16'),
    field('product', 2, 'uint16'),
    field('serialNumber', 3, 'uint32z'),
    field('timeCreated', 4, 'uint32'),
  ],
};

const EVENT: MessageDef = {
  globalNum: 21,
  fields: [
    field('timestamp', 253, 'uint32'),
    field('event', 0, 'enum'),
    field('eventType', 1, 'enum'),
  ],
};

const RECORD: MessageDef = {
  globalNum: 20,
  fields: [
    field('timestamp', 253, 'uint32'),
    field('positionLat', 0, 'sint32'),
    field('positionLong', 1, 'sint32'),
    field('altitude', 2, 'uint16'),
    field('heartRate', 3, 'uint8'),
    field('cadence', 4, 'uint8'),
    field('distance', 5, 'uint32'),
    field('speed', 6, 'uint16'),
    field('power', 7, 'uint16'),
  ],
};

const LAP_SESSION_TOTALS = (session: boolean): FieldDef[] => [
  field('timestamp', 253, 'uint32'),
  field('messageIndex', 254, 'uint16'),
  field('event', 0, 'enum'),
  field('eventType', 1, 'enum'),
  field('startTime', 2, 'uint32'),
  field('totalElapsedTime', 7, 'uint32'),
  field('totalTimerTime', 8, 'uint32'),
  field('totalDistance', 9, 'uint32'),
  field('avgSpeed', session ? 14 : 13, 'uint16'),
  field('maxSpeed', session ? 15 : 14, 'uint16'),
  field('avgHeartRate', session ? 16 : 15, 'uint8'),
  field('maxHeartRate', session ? 17 : 16, 'uint8'),
  field('avgCadence', session ? 18 : 17, 'uint8'),
  field('maxCadence', session ? 19 : 18, 'uint8'),
  field('avgPower', session ? 20 : 19, 'uint16'),
  field('maxPower', session ? 21 : 20, 'uint16'),
  field('totalAscent', session ? 22 : 21, 'uint16'),
  field('sport', session ? 5 : 25, 'enum'),
  field('subSport', session ? 6 : 39, 'enum'),
];

const LAP: MessageDef = {
  globalNum: 19,
  fields: [...LAP_SESSION_TOTALS(false), field('lapTrigger', 24, 'enum')],
};

const SESSION: MessageDef = {
  globalNum: 18,
  fields: [
    ...LAP_SESSION_TOTALS(true),
    field('firstLapIndex', 25, 'uint16'),
    field('numLaps', 26, 'uint16'),
    field('trigger', 28, 'enum'),
  ],
};

const ACTIVITY: MessageDef = {
  globalNum: 34,
  fields: [
    field('timestamp', 253, 'uint32'),
    field('totalTimerTime', 0, 'uint32'),
    field('numSessions', 1, 'uint16'),
    field('type', 2, 'enum'),
    field('event', 3, 'enum'),
    field('eventType', 4, 'enum'),
    field('localTimestamp', 5, 'uint32'),
  ],
};

const HEADER_SIZE = 14;
const PROTOCOL_VERSION = 0x10; // 1.0: no developer fields needed
const PROFILE_VERSION = 2100;

class FitWriter {
  #bytes: number[] = [];
  readonly #localTypes = new Map<MessageDef, number>();

  write(message: MessageDef, values: Record<string, number | undefined>): void {
    let local = this.#localTypes.get(message);
    if (local === undefined) {
      local = this.#localTypes.size;
      if (local > 15) throw new Error('Too many message types for one FIT file');
      this.#localTypes.set(message, local);
      this.#writeDefinition(message, local);
    }
    this.#bytes.push(local);
    for (const def of message.fields) this.#writeValue(def.type, values[def.name]);
  }

  finish(): Uint8Array<ArrayBuffer> {
    const dataSize = this.#bytes.length;
    const file = new Uint8Array(HEADER_SIZE + dataSize + 2);
    const view = new DataView(file.buffer);
    view.setUint8(0, HEADER_SIZE);
    view.setUint8(1, PROTOCOL_VERSION);
    view.setUint16(2, PROFILE_VERSION, true);
    view.setUint32(4, dataSize, true);
    file.set([0x2e, 0x46, 0x49, 0x54], 8); // ".FIT"
    view.setUint16(12, fitCrc(file.subarray(0, 12)), true);
    file.set(this.#bytes, HEADER_SIZE);
    view.setUint16(HEADER_SIZE + dataSize, fitCrc(file.subarray(0, HEADER_SIZE + dataSize)), true);
    return file;
  }

  #writeDefinition(message: MessageDef, local: number): void {
    this.#bytes.push(0x40 | local, 0, 0); // definition header, reserved, little-endian
    this.#pushUint(message.globalNum, 2);
    this.#bytes.push(message.fields.length);
    for (const def of message.fields) {
      const base = BASE_TYPES[def.type];
      this.#bytes.push(def.num, base.size, base.id);
    }
  }

  #writeValue(type: BaseType, value: number | undefined): void {
    const base = BASE_TYPES[type];
    if (value === undefined || !Number.isFinite(value)) {
      this.#pushUint(base.invalid >>> 0, base.size);
      return;
    }
    const rounded = Math.round(value);
    if (type === 'sint32') {
      this.#pushUint(Math.max(-0x7fffffff, Math.min(0x7ffffffe, rounded)) >>> 0, 4);
      return;
    }
    // Stay below the invalid marker, which for unsigned types is the largest value.
    const max = type === 'uint32z' ? 0xffffffff : base.invalid - 1;
    const min = type === 'uint32z' ? 1 : 0;
    this.#pushUint(Math.max(min, Math.min(max, rounded)), base.size);
  }

  #pushUint(value: number, size: number): void {
    for (let i = 0; i < size; i++) this.#bytes.push(Math.floor(value / 2 ** (8 * i)) & 0xff);
  }
}

const CRC_TABLE = [
  0x0000, 0xcc01, 0xd801, 0x1400, 0xf001, 0x3c00, 0x2800, 0xe401, 0xa001, 0x6c00, 0x7800, 0xb401,
  0x5000, 0x9c01, 0x8801, 0x4400,
];

/** The FIT CRC-16, processed four bits at a time as the protocol describes. */
export function fitCrc(bytes: Uint8Array): number {
  let crc = 0;
  for (const byte of bytes) {
    let tmp = CRC_TABLE[crc & 0xf]!;
    crc = (crc >> 4) & 0x0fff;
    crc = crc ^ tmp ^ CRC_TABLE[byte & 0xf]!;
    tmp = CRC_TABLE[crc & 0xf]!;
    crc = (crc >> 4) & 0x0fff;
    crc = crc ^ tmp ^ CRC_TABLE[(byte >> 4) & 0xf]!;
  }
  return crc;
}
