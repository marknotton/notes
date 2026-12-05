// ── Rate limiting (best effort) ───────────────────────────────────────────────
// A token bucket per key, kept in this function instance's memory. With up to
// 3 instances the real ceiling is up to 3× the limit, and a cold start resets
// it. It's there to stop runaway automations, not to be a hard guarantee.

interface Bucket { tokens: number, at: number }

export class RateLimiter {
  private buckets = new Map<string, Bucket>()
  constructor(private perMinute: number, private now: () => number = Date.now) {}

  /** Takes one request. Returns 0 if allowed, otherwise seconds to wait */
  take(key: string): number {
    const t = this.now()
    const rate = this.perMinute / 60_000
    const b = this.buckets.get(key) ?? { tokens: this.perMinute, at: t }
    b.tokens = Math.min(this.perMinute, b.tokens + (t - b.at) * rate)
    b.at = t
    if (b.tokens >= 1) {
      b.tokens -= 1
      this.buckets.set(key, b)
      if (this.buckets.size > 5000) this.prune(t)
      return 0
    }
    this.buckets.set(key, b)
    return Math.ceil((1 - b.tokens) / rate / 1000)
  }

  private prune(t: number) {
    for (const [k, b] of this.buckets) if (t - b.at > 120_000) this.buckets.delete(k)
  }
}
