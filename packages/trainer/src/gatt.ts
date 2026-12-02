/**
 * The minimum a driver needs from a Bluetooth connection.
 *
 * Drivers talk to this interface, not to Web Bluetooth, so they can be tested against a fake
 * device and reused with another transport later. Services and characteristics are identified
 * by their 16-bit assigned numbers.
 */
export interface GattLink {
  readonly deviceName: string;

  /** Open the connection. Subscriptions do not survive a disconnect and must be made again. */
  connect(): Promise<void>;

  /** Close the connection on purpose. Disconnect listeners are still called. */
  disconnect(): void;

  /** Called whenever the connection ends, for any reason. Returns a function to unsubscribe. */
  onDisconnect(listener: () => void): () => void;

  hasCharacteristic(service: number, characteristic: number): Promise<boolean>;

  read(service: number, characteristic: number): Promise<DataView>;

  /** Write with response: resolves once the device has acknowledged the write. */
  write(service: number, characteristic: number, value: Uint8Array<ArrayBuffer>): Promise<void>;

  /** Receive notifications or indications until the connection ends. */
  subscribe(
    service: number,
    characteristic: number,
    listener: (value: DataView) => void,
  ): Promise<void>;
}

/** 16-bit assigned numbers for the services and characteristics this project uses. */
export const Uuid = {
  fitnessMachineService: 0x1826,
  fitnessMachineFeature: 0x2acc,
  indoorBikeData: 0x2ad2,
  supportedPowerRange: 0x2ad8,
  fitnessMachineControlPoint: 0x2ad9,
  fitnessMachineStatus: 0x2ada,

  cyclingPowerService: 0x1818,
  cyclingPowerMeasurement: 0x2a63,

  heartRateService: 0x180d,
  heartRateMeasurement: 0x2a37,
} as const;
