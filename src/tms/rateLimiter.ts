/**
 * Sliding-window rate limiter: at most `limit` calls in any `windowMs`.
 * Callers await `acquire()`; when the window is full they wait for the
 * oldest call to age out. One limiter per TMS API key, because the TMS
 * counts requests per key.
 */
export class RateLimiter {
  private timestamps: number[] = [];
  private queue: Promise<void> = Promise.resolve();

  constructor(
    private readonly limit: number,
    private readonly windowMs = 60_000,
    private readonly now: () => number = Date.now,
    private readonly sleep: (ms: number) => Promise<void> = (ms) =>
      new Promise((r) => setTimeout(r, ms)),
  ) {}

  acquire(): Promise<void> {
    // Chain callers so they take slots in order.
    const next = this.queue.then(() => this.waitForSlot());
    this.queue = next.catch(() => undefined);
    return next;
  }

  /** Called after a 429: treat the window as full until `ms` from now. */
  pause(ms: number): void {
    const until = this.now() + ms - this.windowMs;
    this.timestamps = Array.from({ length: this.limit }, () => until);
  }

  private async waitForSlot(): Promise<void> {
    for (;;) {
      const t = this.now();
      this.timestamps = this.timestamps.filter((ts) => t - ts < this.windowMs);
      if (this.timestamps.length < this.limit) {
        this.timestamps.push(t);
        return;
      }
      const oldest = this.timestamps[0];
      await this.sleep(Math.max(oldest + this.windowMs - t, 10));
    }
  }
}
