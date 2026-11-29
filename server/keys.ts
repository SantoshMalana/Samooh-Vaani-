/*
 * A ring of API keys for one service.
 * Calls go round-robin across the keys. A key that is rejected (bad key, no
 * quota left) or rate-limited is rested for a while and the same call is
 * retried with the next key, so one exhausted key does not stop a meeting.
 */
import { KeyNotSet, Upstream } from './errors';

const REST_RATE_LIMITED_MS = 60 * 1000;
const REST_REJECTED_MS = 10 * 60 * 1000;
const MAX_TRIES = 4;

export class KeyRing {
  private readonly keys: string[];
  private next = 0;
  private restUntil = new Map<string, number>();

  constructor(private feature: string, keys: string[]) {
    this.keys = Array.from(new Set(keys.map((k) => k.trim()).filter(Boolean)));
  }

  get size() { return this.keys.length; }
  get available() { const now = Date.now(); return this.keys.filter((k) => (this.restUntil.get(k) || 0) <= now).length; }

  /** The next key that is not resting, or the one that wakes up soonest. */
  private pick(): string {
    const now = Date.now();
    for (let i = 0; i < this.keys.length; i++) {
      const key = this.keys[(this.next + i) % this.keys.length];
      if ((this.restUntil.get(key) || 0) <= now) {
        this.next = (this.next + i + 1) % this.keys.length;
        return key;
      }
    }
    return this.keys.slice().sort((a, b) => (this.restUntil.get(a) || 0) - (this.restUntil.get(b) || 0))[0];
  }

  /** Run `call` with a key, moving to the next key when the service rejects or throttles one. */
  async use<T>(call: (key: string) => Promise<T>): Promise<T> {
    if (!this.keys.length) throw new KeyNotSet(this.feature);
    let last: unknown;
    const tries = Math.min(this.keys.length, MAX_TRIES);
    for (let i = 0; i < tries; i++) {
      const key = this.pick();
      try {
        return await call(key);
      } catch (e) {
        last = e;
        if (!(e instanceof Upstream) || ![401, 402, 403, 429].includes(e.status)) throw e;
        this.restUntil.set(key, Date.now() + (e.status === 429 ? REST_RATE_LIMITED_MS : REST_REJECTED_MS));
      }
    }
    throw last;
  }
}

/** Show enough of a key to tell keys apart, never the whole thing. */
export const mask = (key: string) => (key.length <= 12 ? '****' : key.slice(0, 6) + '…' + key.slice(-4));
