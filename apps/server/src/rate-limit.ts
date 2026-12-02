/**
 * Counts attempts per key in a fixed window, in memory. Enough for one server process; a
 * restart forgets the counts, which only gives an attacker a fresh window after a restart.
 */
export class RateLimiter {
  readonly #limit: number;
  readonly #windowMs: number;
  readonly #now: () => number;
  readonly #windows = new Map<string, { start: number; count: number }>();

  constructor(options: { limit: number; windowMs: number; now?: () => number }) {
    this.#limit = options.limit;
    this.#windowMs = options.windowMs;
    this.#now = options.now ?? Date.now;
  }

  /**
   * Record an attempt for each key. Returns 0 if all of them are within the limit, otherwise
   * the seconds until the most limited one may try again (and the attempt is not counted).
   */
  attempt(...keys: string[]): number {
    const now = this.#now();
    if (this.#windows.size > 10_000) this.#prune(now);
    let waitMs = 0;
    for (const key of keys) {
      const window = this.#windows.get(key);
      if (window && now - window.start < this.#windowMs && window.count >= this.#limit) {
        waitMs = Math.max(waitMs, window.start + this.#windowMs - now);
      }
    }
    if (waitMs > 0) return Math.ceil(waitMs / 1000);
    for (const key of keys) {
      const window = this.#windows.get(key);
      if (!window || now - window.start >= this.#windowMs) {
        this.#windows.set(key, { start: now, count: 1 });
      } else {
        window.count++;
      }
    }
    return 0;
  }

  #prune(now: number): void {
    for (const [key, window] of this.#windows) {
      if (now - window.start >= this.#windowMs) this.#windows.delete(key);
    }
  }
}
