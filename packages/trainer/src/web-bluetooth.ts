/**
 * Web Bluetooth transport. This is the only file in the package that touches the browser API;
 * it is kept thin because it cannot be tested without hardware.
 *
 * Imported separately as `@ohc/trainer/web-bluetooth` so that code running outside a browser
 * does not need the Web Bluetooth types.
 */
import { type GattLink, Uuid } from './gatt.ts';

/** Chrome and Edge on Windows, macOS, Android and ChromeOS. Not Safari, not Firefox. */
export function isWebBluetoothAvailable(): boolean {
  return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
}

export type DeviceKind = 'trainer' | 'heartRate' | 'powerMeter';

const REQUEST_OPTIONS: Record<DeviceKind, RequestDeviceOptions> = {
  trainer: {
    filters: [{ services: [Uuid.fitnessMachineService] }],
    optionalServices: [Uuid.cyclingPowerService, Uuid.heartRateService],
  },
  heartRate: { filters: [{ services: [Uuid.heartRateService] }] },
  powerMeter: { filters: [{ services: [Uuid.cyclingPowerService] }] },
};

/**
 * Show the browser's device chooser. Must be called from a user gesture such as a click.
 * Rejects with a `NotFoundError` DOMException if the user cancels.
 */
export async function requestDevice(kind: DeviceKind): Promise<WebBluetoothLink> {
  const device = await navigator.bluetooth.requestDevice(REQUEST_OPTIONS[kind]);
  return new WebBluetoothLink(device);
}

/** True if the error is the user dismissing the device chooser, which is not a failure. */
export function isChooserCancelled(error: unknown): boolean {
  return error instanceof DOMException && error.name === 'NotFoundError';
}

export class WebBluetoothLink implements GattLink {
  readonly #device: BluetoothDevice;
  readonly #disconnectListeners = new Set<() => void>();
  #characteristics = new Map<string, Promise<BluetoothRemoteGATTCharacteristic>>();

  constructor(device: BluetoothDevice) {
    this.#device = device;
    device.addEventListener('gattserverdisconnected', () => {
      this.#characteristics = new Map();
      for (const listener of this.#disconnectListeners) listener();
    });
  }

  get deviceName(): string {
    return this.#device.name ?? 'Unnamed device';
  }

  async connect(): Promise<void> {
    const { gatt } = this.#device;
    if (!gatt) throw new Error('This device does not offer a GATT connection');
    this.#characteristics = new Map();
    await gatt.connect();
  }

  disconnect(): void {
    this.#device.gatt?.disconnect();
  }

  onDisconnect(listener: () => void): () => void {
    this.#disconnectListeners.add(listener);
    return () => {
      this.#disconnectListeners.delete(listener);
    };
  }

  async hasCharacteristic(service: number, characteristic: number): Promise<boolean> {
    try {
      await this.#characteristic(service, characteristic);
      return true;
    } catch {
      return false;
    }
  }

  async read(service: number, characteristic: number): Promise<DataView> {
    return (await this.#characteristic(service, characteristic)).readValue();
  }

  async write(
    service: number,
    characteristic: number,
    value: Uint8Array<ArrayBuffer>,
  ): Promise<void> {
    await (await this.#characteristic(service, characteristic)).writeValueWithResponse(value);
  }

  async subscribe(
    service: number,
    characteristic: number,
    listener: (value: DataView) => void,
  ): Promise<void> {
    const target = await this.#characteristic(service, characteristic);
    target.addEventListener('characteristicvaluechanged', () => {
      if (target.value) listener(target.value);
    });
    // Enables notifications or indications, whichever the characteristic supports.
    await target.startNotifications();
  }

  /** Look up a characteristic once per connection. */
  #characteristic(
    service: number,
    characteristic: number,
  ): Promise<BluetoothRemoteGATTCharacteristic> {
    const id = `${service}/${characteristic}`;
    let found = this.#characteristics.get(id);
    if (!found) {
      const { gatt } = this.#device;
      found = gatt?.connected
        ? gatt.getPrimaryService(service).then((s) => s.getCharacteristic(characteristic))
        : Promise.reject(new Error('Not connected'));
      this.#characteristics.set(id, found);
      // A failed lookup must not be cached, or a later retry could never succeed.
      found.catch(() => {
        if (this.#characteristics.get(id) === found) this.#characteristics.delete(id);
      });
    }
    return found;
  }
}
