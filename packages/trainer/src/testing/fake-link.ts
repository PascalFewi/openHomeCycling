import type { GattLink } from '../gatt.ts';

const key = (service: number, characteristic: number) => `${service}/${characteristic}`;

/**
 * An in-memory Bluetooth device for tests. It holds characteristic values, delivers
 * notifications, and can be made to drop the connection or refuse to connect.
 */
export class FakeGattLink implements GattLink {
  readonly deviceName: string;

  /** Number of upcoming `connect` calls that should fail. */
  failNextConnects = 0;
  connectCount = 0;

  readonly #values = new Map<string, Uint8Array<ArrayBuffer>>();
  readonly #subscribers = new Map<string, Set<(value: DataView) => void>>();
  readonly #disconnectListeners = new Set<() => void>();
  #connected = false;

  constructor(deviceName = 'Fake device') {
    this.deviceName = deviceName;
  }

  get connected(): boolean {
    return this.#connected;
  }

  /** Define a characteristic and its readable value. */
  setValue(service: number, characteristic: number, value: Uint8Array<ArrayBuffer>): void {
    this.#values.set(key(service, characteristic), value);
  }

  /** Deliver a notification or indication to current subscribers. */
  notify(service: number, characteristic: number, value: Uint8Array<ArrayBuffer>): void {
    if (!this.#connected) return;
    const view = new DataView(value.buffer, value.byteOffset, value.byteLength);
    for (const listener of this.#subscribers.get(key(service, characteristic)) ?? []) {
      listener(view);
    }
  }

  isSubscribed(service: number, characteristic: number): boolean {
    return (this.#subscribers.get(key(service, characteristic))?.size ?? 0) > 0;
  }

  /** Simulate the connection dropping, as when the trainer loses power or goes out of range. */
  drop(): void {
    if (!this.#connected) return;
    this.#connected = false;
    this.#subscribers.clear();
    for (const listener of this.#disconnectListeners) listener();
  }

  connect(): Promise<void> {
    this.connectCount++;
    if (this.failNextConnects > 0) {
      this.failNextConnects--;
      return Promise.reject(new Error('Fake device is out of range'));
    }
    this.#connected = true;
    return Promise.resolve();
  }

  disconnect(): void {
    this.drop();
  }

  onDisconnect(listener: () => void): () => void {
    this.#disconnectListeners.add(listener);
    return () => {
      this.#disconnectListeners.delete(listener);
    };
  }

  hasCharacteristic(service: number, characteristic: number): Promise<boolean> {
    return Promise.resolve(this.#values.has(key(service, characteristic)));
  }

  read(service: number, characteristic: number): Promise<DataView> {
    const value = this.#values.get(key(service, characteristic));
    if (!this.#connected) return Promise.reject(new Error('Not connected'));
    if (!value)
      return Promise.reject(new Error(`No characteristic ${key(service, characteristic)}`));
    return Promise.resolve(new DataView(value.buffer, value.byteOffset, value.byteLength));
  }

  write(service: number, characteristic: number, value: Uint8Array<ArrayBuffer>): Promise<void> {
    if (!this.#connected) return Promise.reject(new Error('Not connected'));
    this.handleWrite(service, characteristic, value);
    return Promise.resolve();
  }

  subscribe(
    service: number,
    characteristic: number,
    listener: (value: DataView) => void,
  ): Promise<void> {
    if (!this.#connected) return Promise.reject(new Error('Not connected'));
    const id = key(service, characteristic);
    if (!this.#values.has(id)) return Promise.reject(new Error(`No characteristic ${id}`));
    let listeners = this.#subscribers.get(id);
    if (!listeners) this.#subscribers.set(id, (listeners = new Set()));
    listeners.add(listener);
    return Promise.resolve();
  }

  /** Override to react to writes. The default ignores them. */
  protected handleWrite(
    _service: number,
    _characteristic: number,
    _value: Uint8Array<ArrayBuffer>,
  ): void {}
}
