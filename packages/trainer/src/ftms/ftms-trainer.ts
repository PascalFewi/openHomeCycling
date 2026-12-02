import { GattDevice, type GattDeviceOptions } from '../device.ts';
import { type GattLink, Uuid } from '../gatt.ts';
import {
  NO_CAPABILITIES,
  type Trainer,
  type TrainerCapabilities,
  type TrainerMeasurement,
} from '../trainer.ts';
import {
  ControlOp,
  type ControlPointResponse,
  type ControlResult,
  encodeRequestControl,
  encodeSetIndoorBikeSimulation,
  encodeSetTargetPower,
  encodeStartOrResume,
  type IndoorBikeData,
  type MachineStatus,
  parseControlPointResponse,
  parseFitnessMachineFeature,
  parseIndoorBikeData,
  parseMachineStatus,
  parseSupportedPowerRange,
  type PowerRange,
} from './codec.ts';

export interface FtmsTrainerOptions extends GattDeviceOptions {
  /** How long to wait for the trainer to confirm a command, in seconds. Default 5. */
  commandTimeoutS?: number;
  /** Rolling resistance coefficient sent with every gradient. Default 0.004. */
  crr?: number;
  /**
   * Wind resistance coefficient in kg/m sent with every gradient: half of air density times
   * drag area. Default 0.2, which matches the engine's default rider.
   */
  windResistanceKgPerM?: number;
}

/** A command the trainer answered with something other than success, or did not answer. */
export class TrainerCommandError extends Error {
  readonly opCode: number;
  readonly result: ControlResult | 'timeout' | 'disconnected';

  constructor(opCode: number, result: ControlResult | 'timeout' | 'disconnected') {
    super(`Trainer command 0x${opCode.toString(16).padStart(2, '0')} failed: ${result}`);
    this.name = 'TrainerCommandError';
    this.opCode = opCode;
    this.result = result;
  }
}

interface PendingCommand {
  opCode: number;
  resolve: (response: ControlPointResponse) => void;
  reject: (error: Error) => void;
}

/**
 * Driver for a smart trainer that speaks the Bluetooth Fitness Machine Service.
 *
 * The trainer accepts one command at a time and confirms each with an indication, so commands
 * are queued and each waits for its confirmation. Gradient and target-power updates are
 * coalesced: if several arrive while one is being sent, only the latest is sent next.
 */
export class FtmsTrainer extends GattDevice implements Trainer {
  readonly #commandTimeoutMs: number;
  readonly #crr: number;
  readonly #windResistanceKgPerM: number;

  readonly #measurementListeners = new Set<(measurement: TrainerMeasurement) => void>();
  readonly #bikeDataListeners = new Set<(data: IndoorBikeData) => void>();
  readonly #statusListeners = new Set<(status: MachineStatus) => void>();

  #capabilities: TrainerCapabilities = NO_CAPABILITIES;
  #measurement: TrainerMeasurement = { powerW: 0, cadenceRpm: null, heartRateBpm: null };

  /** Commands run one after another along this chain. */
  #queue: Promise<unknown> = Promise.resolve();
  #pending: PendingCommand | null = null;

  #ready = false;
  #hasControl = false;
  /** The mode command the app wants in effect, and the one the trainer last confirmed. */
  #desired: Uint8Array<ArrayBuffer> | null = null;
  #applied: Uint8Array<ArrayBuffer> | null = null;
  #applying: Promise<void> | null = null;

  constructor(link: GattLink, options: FtmsTrainerOptions = {}) {
    super(link, options);
    this.#commandTimeoutMs = (options.commandTimeoutS ?? 5) * 1000;
    this.#crr = options.crr ?? 0.004;
    this.#windResistanceKgPerM = options.windResistanceKgPerM ?? 0.2;
  }

  get capabilities(): TrainerCapabilities {
    return this.#capabilities;
  }

  onMeasurement(listener: (measurement: TrainerMeasurement) => void): () => void {
    return subscribe(this.#measurementListeners, listener);
  }

  /** Every decoded Indoor Bike Data packet, for diagnostics. */
  onBikeData(listener: (data: IndoorBikeData) => void): () => void {
    return subscribe(this.#bikeDataListeners, listener);
  }

  /** Status notifications from the trainer, for diagnostics. */
  onStatus(listener: (status: MachineStatus) => void): () => void {
    return subscribe(this.#statusListeners, listener);
  }

  setGrade(grade: number): Promise<void> {
    if (this.#ready && !this.#capabilities.simulation) {
      return Promise.reject(new Error('This trainer does not support gradient simulation'));
    }
    this.#desired = encodeSetIndoorBikeSimulation({
      windSpeedMps: 0,
      grade,
      crr: this.#crr,
      windResistanceKgPerM: this.#windResistanceKgPerM,
    });
    return this.#apply();
  }

  setTargetPower(powerW: number): Promise<void> {
    if (this.#ready && !this.#capabilities.erg) {
      return Promise.reject(new Error('This trainer does not support ERG mode'));
    }
    this.#desired = encodeSetTargetPower(clampToRange(powerW, this.#capabilities.powerRange));
    return this.#apply();
  }

  protected override async initialize(): Promise<void> {
    const { link } = this;
    const service = Uuid.fitnessMachineService;
    this.#ready = false;
    this.#hasControl = false;
    this.#applied = null;

    const feature = parseFitnessMachineFeature(
      await link.read(service, Uuid.fitnessMachineFeature),
    );
    let powerRange: PowerRange | null = null;
    if (feature.powerTarget && (await link.hasCharacteristic(service, Uuid.supportedPowerRange))) {
      powerRange = parseSupportedPowerRange(await link.read(service, Uuid.supportedPowerRange));
    }
    this.#capabilities = {
      simulation: feature.indoorBikeSimulation,
      erg: feature.powerTarget,
      powerRange,
    };

    await link.subscribe(service, Uuid.indoorBikeData, (value) => this.#handleBikeData(value));
    await link.subscribe(service, Uuid.fitnessMachineControlPoint, (value) =>
      this.#handleControlResponse(value),
    );
    if (await link.hasCharacteristic(service, Uuid.fitnessMachineStatus)) {
      await link.subscribe(service, Uuid.fitnessMachineStatus, (value) =>
        this.#handleStatus(value),
      );
    }

    await this.#takeControl();
    // Starting fails with "operation failed" if a session is already running; either way the
    // trainer is then in a running session, which is all that is needed.
    await this.#exchange(encodeStartOrResume());

    this.#ready = true;
    // After a reconnection, put the trainer back in the mode the app last asked for.
    if (this.#desired) await this.#apply();
  }

  protected override onLinkLost(): void {
    this.#ready = false;
    this.#hasControl = false;
    this.#applied = null;
    const pending = this.#pending;
    this.#pending = null;
    pending?.reject(new TrainerCommandError(pending.opCode, 'disconnected'));
    // Without a connection there is no power; say so, so that a ride coasts and pauses.
    this.#measurement = { powerW: 0, cadenceRpm: null, heartRateBpm: null };
    this.#emitMeasurement();
  }

  /** Send the desired mode command until the trainer has confirmed the latest one. */
  #apply(): Promise<void> {
    if (!this.#ready) return Promise.resolve();
    this.#applying ??= this.#applyLoop().finally(() => {
      this.#applying = null;
    });
    return this.#applying;
  }

  async #applyLoop(): Promise<void> {
    while (this.#ready && this.#desired && !sameBytes(this.#desired, this.#applied)) {
      const command = this.#desired;
      if (!this.#hasControl) await this.#takeControl();
      await this.#command(command);
      this.#applied = command;
    }
  }

  async #takeControl(): Promise<void> {
    const response = await this.#exchange(encodeRequestControl());
    if (response.result !== 'success') {
      throw new TrainerCommandError(ControlOp.requestControl, response.result);
    }
    this.#hasControl = true;
  }

  /** Send a command and require success. Regains control once if the trainer withdrew it. */
  async #command(bytes: Uint8Array<ArrayBuffer>): Promise<void> {
    let response = await this.#exchange(bytes);
    if (response.result === 'controlNotPermitted') {
      await this.#takeControl();
      response = await this.#exchange(bytes);
    }
    if (response.result !== 'success') {
      throw new TrainerCommandError(bytes[0]!, response.result);
    }
  }

  /** Queue a command and resolve with the trainer's response to it. */
  #exchange(bytes: Uint8Array<ArrayBuffer>): Promise<ControlPointResponse> {
    const result = this.#queue.then(() => this.#exchangeNow(bytes));
    this.#queue = result.catch(() => {});
    return result;
  }

  #exchangeNow(bytes: Uint8Array<ArrayBuffer>): Promise<ControlPointResponse> {
    const opCode = bytes[0]!;
    return new Promise((resolve, reject) => {
      const pending: PendingCommand = {
        opCode,
        resolve: (response) => {
          clearTimeout(timer);
          resolve(response);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      };
      const fail = (error: Error) => {
        if (this.#pending !== pending) return;
        this.#pending = null;
        pending.reject(error);
      };
      const timer = setTimeout(
        () => fail(new TrainerCommandError(opCode, 'timeout')),
        this.#commandTimeoutMs,
      );
      this.#pending = pending;
      this.link
        .write(Uuid.fitnessMachineService, Uuid.fitnessMachineControlPoint, bytes)
        .catch((error: unknown) => fail(error instanceof Error ? error : new Error(String(error))));
    });
  }

  #handleControlResponse(value: DataView): void {
    const response = parseControlPointResponse(value);
    const pending = this.#pending;
    if (!response || !pending || response.requestOpCode !== pending.opCode) return;
    this.#pending = null;
    pending.resolve(response);
  }

  #handleBikeData(value: DataView): void {
    let data: IndoorBikeData;
    try {
      data = parseIndoorBikeData(value);
    } catch {
      return; // A malformed packet is dropped; the next one arrives within a second.
    }
    // A record may be split over several packets, so keep what the others carried.
    this.#measurement = {
      powerW: data.powerW ?? this.#measurement.powerW,
      cadenceRpm: data.cadenceRpm ?? this.#measurement.cadenceRpm,
      heartRateBpm: data.heartRateBpm ?? this.#measurement.heartRateBpm,
    };
    for (const listener of this.#bikeDataListeners) listener(data);
    this.#emitMeasurement();
  }

  #handleStatus(value: DataView): void {
    let status: MachineStatus;
    try {
      status = parseMachineStatus(value);
    } catch {
      return;
    }
    if (status.kind === 'controlPermissionLost' || status.kind === 'reset') {
      // Control is requested again with the next command.
      this.#hasControl = false;
      this.#applied = null;
    }
    for (const listener of this.#statusListeners) listener(status);
  }

  #emitMeasurement(): void {
    for (const listener of this.#measurementListeners) listener(this.#measurement);
  }
}

function subscribe<T>(listeners: Set<T>, listener: T): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function sameBytes(a: Uint8Array, b: Uint8Array | null): boolean {
  return b !== null && a.length === b.length && a.every((byte, index) => byte === b[index]);
}

function clampToRange(powerW: number, range: PowerRange | null): number {
  const watts = Math.max(0, powerW);
  return range ? Math.max(range.minW, Math.min(range.maxW, watts)) : watts;
}
