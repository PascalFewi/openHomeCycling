import type { GattLink } from './gatt.ts';
import type { ConnectionState } from './trainer.ts';

export interface GattDeviceOptions {
  /**
   * Waits before each reconnection attempt, in seconds. The last value repeats.
   * Default 1, 2, 4, 8.
   */
  reconnectDelaysS?: readonly number[];
  /** Give up and report `disconnected` after this many failed attempts. Default 30. */
  maxReconnectAttempts?: number;
}

/**
 * Connection lifecycle shared by every Bluetooth device driver: connect, report state, and
 * reconnect automatically when the link drops.
 *
 * A subclass implements `initialize`, which runs after every successful (re)connection and
 * must set up subscriptions again, because they do not survive a disconnect.
 */
export abstract class GattDevice {
  protected readonly link: GattLink;

  readonly #reconnectDelaysS: readonly number[];
  readonly #maxReconnectAttempts: number;
  readonly #listeners = new Set<(state: ConnectionState) => void>();

  #state: ConnectionState = 'disconnected';
  #reconnecting = false;
  #cancelWait: (() => void) | null = null;

  constructor(link: GattLink, options: GattDeviceOptions = {}) {
    this.link = link;
    this.#reconnectDelaysS = options.reconnectDelaysS ?? [1, 2, 4, 8];
    this.#maxReconnectAttempts = options.maxReconnectAttempts ?? 30;
    link.onDisconnect(() => this.#handleLinkLost());
  }

  get name(): string {
    return this.link.deviceName;
  }

  get connectionState(): ConnectionState {
    return this.#state;
  }

  onConnectionChange(listener: (state: ConnectionState) => void): () => void {
    this.#listeners.add(listener);
    return () => {
      this.#listeners.delete(listener);
    };
  }

  /** Connect and get ready for use. Does nothing if already connected or connecting. */
  async connect(): Promise<void> {
    if (this.#state !== 'disconnected') return;
    this.#setState('connecting');
    try {
      await this.link.connect();
      await this.initialize();
      this.#setState('connected');
    } catch (error) {
      this.#setState('disconnected');
      this.link.disconnect();
      throw error;
    }
  }

  /** Disconnect on purpose. Stops any reconnection in progress. */
  disconnect(): Promise<void> {
    this.#setState('disconnected');
    this.#cancelWait?.();
    this.link.disconnect();
    return Promise.resolve();
  }

  /** Set up the device after a (re)connection: read features, subscribe, take control. */
  protected abstract initialize(): Promise<void>;

  /** Called when the link drops, before any reconnection. Fail anything that was waiting. */
  protected onLinkLost(): void {}

  #setState(state: ConnectionState): void {
    if (state === this.#state) return;
    this.#state = state;
    for (const listener of this.#listeners) listener(state);
  }

  #handleLinkLost(): void {
    this.onLinkLost();
    // Losing the link while connecting is reported by connect() itself, and after a deliberate
    // disconnect there is nothing to recover.
    if (this.#state !== 'connected') return;
    this.#setState('reconnecting');
    if (!this.#reconnecting) void this.#reconnect();
  }

  async #reconnect(): Promise<void> {
    this.#reconnecting = true;
    try {
      for (let attempt = 0; attempt < this.#maxReconnectAttempts; attempt++) {
        const delays = this.#reconnectDelaysS;
        const delayS = delays[Math.min(attempt, delays.length - 1)] ?? 1;
        await this.#wait(delayS);
        if (this.#state !== 'reconnecting') return;
        try {
          await this.link.connect();
          if (this.#state === 'reconnecting') await this.initialize();
          if (this.#state !== 'reconnecting') {
            // Disconnected on purpose while this attempt was in flight.
            this.link.disconnect();
            return;
          }
          this.#setState('connected');
          return;
        } catch {
          // Leave nothing half-open, then try again after the next delay.
          this.link.disconnect();
        }
      }
      if (this.#state === 'reconnecting') {
        this.#setState('disconnected');
        this.link.disconnect();
      }
    } finally {
      this.#reconnecting = false;
    }
  }

  #wait(seconds: number): Promise<void> {
    return new Promise((resolve) => {
      const finish = () => {
        clearTimeout(timer);
        this.#cancelWait = null;
        resolve();
      };
      const timer = setTimeout(finish, seconds * 1000);
      this.#cancelWait = finish;
    });
  }
}
