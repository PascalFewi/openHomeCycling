import {
  ControlOp,
  type ControlResult,
  encodeControlPointResponse,
  encodeFitnessMachineFeature,
  encodeIndoorBikeData,
  encodeSupportedPowerRange,
  type IndoorBikeData,
  parseSimulationParameters,
  type PowerRange,
  type SimulationParameters,
  StatusOp,
} from '../ftms/codec.ts';
import { Uuid } from '../gatt.ts';
import { FakeGattLink } from './fake-link.ts';

export interface FakeFtmsDeviceOptions {
  name?: string;
  simulation?: boolean;
  erg?: boolean;
  /** Null leaves out the Supported Power Range characteristic. */
  powerRange?: PowerRange | null;
  /** Whether the device exposes the Fitness Machine Status characteristic. Default true. */
  status?: boolean;
}

type Result = Exclude<ControlResult, 'unknown'>;

/**
 * A trainer that speaks FTMS at the byte level, following the rules of the specification:
 * commands need control permission, each is answered with an indication, and a second start
 * fails. Tests use it to exercise the real driver without hardware.
 */
export class FakeFtmsDevice extends FakeGattLink {
  /** Every command written to the control point, oldest first. */
  readonly commands: Uint8Array<ArrayBuffer>[] = [];

  hasControl = false;
  started = false;
  simulation: SimulationParameters | null = null;
  targetPowerW: number | null = null;

  /** When true the device accepts writes but never answers, as a hung trainer would. */
  silent = false;
  /** Results to give instead of the normal one, by op code, each used once. */
  readonly forcedResults = new Map<number, Result>();

  readonly #targetFeatures: number;

  constructor(options: FakeFtmsDeviceOptions = {}) {
    super(options.name ?? 'Fake FTMS trainer');
    const {
      simulation = true,
      erg = true,
      powerRange = { minW: 0, maxW: 2000, incrementW: 1 },
    } = options;
    const service = Uuid.fitnessMachineService;

    const machineFeatures = (1 << 1) | (1 << 14); // cadence, power measurement
    this.#targetFeatures = (erg ? 1 << 3 : 0) | (simulation ? 1 << 13 : 0);
    this.setValue(
      service,
      Uuid.fitnessMachineFeature,
      encodeFitnessMachineFeature(machineFeatures, this.#targetFeatures),
    );
    this.setValue(service, Uuid.indoorBikeData, new Uint8Array(0));
    this.setValue(service, Uuid.fitnessMachineControlPoint, new Uint8Array(0));
    if (options.status ?? true)
      this.setValue(service, Uuid.fitnessMachineStatus, new Uint8Array(0));
    if (erg && powerRange) {
      this.setValue(service, Uuid.supportedPowerRange, encodeSupportedPowerRange(powerRange));
    }
  }

  /** Commands of one kind, for assertions. */
  commandsWithOp(opCode: number): Uint8Array<ArrayBuffer>[] {
    return this.commands.filter((command) => command[0] === opCode);
  }

  sendBikeData(data: IndoorBikeData, options?: { resistanceBytes?: 1 | 2 }): void {
    this.notify(
      Uuid.fitnessMachineService,
      Uuid.indoorBikeData,
      encodeIndoorBikeData(data, options),
    );
  }

  sendStatus(bytes: Uint8Array<ArrayBuffer>): void {
    this.notify(Uuid.fitnessMachineService, Uuid.fitnessMachineStatus, bytes);
  }

  /** Withdraw control, as a trainer does when another app or its own buttons take over. */
  revokeControl(): void {
    this.hasControl = false;
    this.sendStatus(Uint8Array.of(StatusOp.controlPermissionLost));
  }

  override drop(): void {
    this.hasControl = false;
    this.started = false;
    super.drop();
  }

  protected override handleWrite(
    service: number,
    characteristic: number,
    value: Uint8Array<ArrayBuffer>,
  ): void {
    if (service !== Uuid.fitnessMachineService) return;
    if (characteristic !== Uuid.fitnessMachineControlPoint) return;
    const command = value.slice();
    this.commands.push(command);
    if (this.silent) return;
    const opCode = command[0]!;
    const result = this.forcedResults.get(opCode) ?? this.#execute(command);
    this.forcedResults.delete(opCode);
    // The indication follows the write response, never precedes it.
    queueMicrotask(() =>
      this.notify(service, characteristic, encodeControlPointResponse(opCode, result)),
    );
  }

  #execute(command: Uint8Array<ArrayBuffer>): Result {
    const opCode = command[0]!;
    const view = new DataView(command.buffer);
    if (opCode === ControlOp.requestControl) {
      this.hasControl = true;
      return 'success';
    }
    if (!this.hasControl) return 'controlNotPermitted';

    switch (opCode) {
      case ControlOp.reset:
        this.hasControl = false;
        this.started = false;
        this.simulation = null;
        this.targetPowerW = null;
        return 'success';
      case ControlOp.startOrResume:
        if (this.started) return 'operationFailed';
        this.started = true;
        return 'success';
      case ControlOp.stopOrPause:
        if (!this.started) return 'operationFailed';
        this.started = false;
        return 'success';
      case ControlOp.setTargetPower:
        if (!this.#supports(3)) return 'opCodeNotSupported';
        if (command.length !== 3) return 'invalidParameter';
        this.targetPowerW = view.getInt16(1, true);
        this.simulation = null;
        return 'success';
      case ControlOp.setIndoorBikeSimulation:
        if (!this.#supports(13)) return 'opCodeNotSupported';
        if (command.length !== 7) return 'invalidParameter';
        this.simulation = parseSimulationParameters(view, 1);
        this.targetPowerW = null;
        return 'success';
      default:
        return 'opCodeNotSupported';
    }
  }

  #supports(targetSettingBit: number): boolean {
    return (this.#targetFeatures & (1 << targetSettingBit)) !== 0;
  }
}
