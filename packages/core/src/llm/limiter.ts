const WINDOW_MS = 60_000;

/**
 * Allows at most `rpm` requests in any 60-second window. A token bucket would allow a full bucket plus
 * a minute of refill, up to twice the limit, which hosted services answer with 429.
 */
export class RateLimiter {
  readonly #rpm: number | null;
  readonly #now: () => number;
  readonly #sleep: (ms: number) => Promise<void>;
  #recent: number[] = [];
  #queue: Promise<void> = Promise.resolve();

  constructor(rpm: number | null, now: () => number, sleep: (ms: number) => Promise<void>) {
    this.#rpm = rpm;
    this.#now = now;
    this.#sleep = sleep;
  }

  /** Resolves when a request may be sent. Callers are served in order. */
  take(): Promise<void> {
    const turn = this.#queue.then(() => this.#wait());
    this.#queue = turn.catch(() => undefined);
    return turn;
  }

  async #wait(): Promise<void> {
    if (this.#rpm === null) return;
    for (;;) {
      const now = this.#now();
      // A time in the future means the clock was set back; treat it as just now.
      this.#recent = this.#recent
        .filter((at) => at > now - WINDOW_MS)
        .map((at) => Math.min(at, now));
      const oldest = this.#recent[0];
      if (oldest === undefined || this.#recent.length < this.#rpm) {
        this.#recent.push(now);
        return;
      }
      await this.#sleep(oldest + WINDOW_MS - now);
    }
  }
}
