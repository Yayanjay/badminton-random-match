export interface RateLimitCheckResult {
  allowed: boolean;
  remaining: number;
  retryAfterSeconds: number;
}

export class SlidingWindowRateLimiter {
  private readonly maxAttempts: number;
  private readonly windowMs: number;
  private readonly maxTrackedIps: number;
  private readonly failures = new Map<string, number[]>();

  constructor(options?: { maxAttempts?: number; windowMs?: number; maxTrackedIps?: number }) {
    this.maxAttempts = options?.maxAttempts ?? 5;
    this.windowMs = options?.windowMs ?? 15 * 60 * 1000; // 15 minutes
    this.maxTrackedIps = options?.maxTrackedIps ?? 10_000;
  }

  private prune(ip: string, nowMs: number): number[] {
    const cutoff = nowMs - this.windowMs;
    const list = this.failures.get(ip);
    if (!list) return [];
    const active = list.filter((ts) => ts > cutoff);
    if (active.length === 0) {
      this.failures.delete(ip);
    } else {
      this.failures.set(ip, active);
    }
    return active;
  }

  check(ip: string, nowMs = Date.now()): RateLimitCheckResult {
    const active = this.prune(ip, nowMs);
    if (active.length >= this.maxAttempts) {
      const oldest = active[0];
      const retryAfterMs = Math.max(1000, oldest + this.windowMs - nowMs);
      return {
        allowed: false,
        remaining: 0,
        retryAfterSeconds: Math.ceil(retryAfterMs / 1000),
      };
    }
    return {
      allowed: true,
      remaining: this.maxAttempts - active.length,
      retryAfterSeconds: 0,
    };
  }

  recordFailure(ip: string, nowMs = Date.now()): void {
    const active = this.prune(ip, nowMs);
    active.push(nowMs);
    this.failures.set(ip, active);

    // Prevent unbounded memory growth under IP-spray traffic
    if (this.failures.size > this.maxTrackedIps) {
      const cutoff = nowMs - this.windowMs;
      for (const [key, timestamps] of this.failures.entries()) {
        if (timestamps.every((t) => t <= cutoff)) {
          this.failures.delete(key);
        }
      }
      if (this.failures.size > this.maxTrackedIps) {
        const firstKey = this.failures.keys().next().value;
        if (firstKey !== undefined) {
          this.failures.delete(firstKey);
        }
      }
    }
  }

  reset(ip: string): void {
    this.failures.delete(ip);
  }
}

export type ClientIpTrustMode = 'none' | 'proxy' | 'cloudflare';

export interface ExtractClientIpOptions {
  /**
   * Controls which proxy headers (if any) are trusted:
   * - 'none' (default): ignore all proxy headers and return fallbackIp (or 'unknown').
   * - 'proxy': trust x-forwarded-for (first entry), then x-real-ip, falling back to fallbackIp.
   * - 'cloudflare': trust ONLY cf-connecting-ip (ignore x-forwarded-for / x-real-ip), falling back to fallbackIp.
   */
  trustMode?: ClientIpTrustMode;
  fallbackIp?: string;
}

export function extractClientIp(
  headers: Headers,
  options?: ExtractClientIpOptions,
): string {
  const trustMode = options?.trustMode ?? 'none';
  const fallback = options?.fallbackIp?.trim() || 'unknown';

  if (trustMode === 'cloudflare') {
    const cfIp = headers.get('cf-connecting-ip')?.trim();
    return cfIp || fallback;
  }

  if (trustMode === 'proxy') {
    const xff = headers.get('x-forwarded-for');
    if (xff) {
      const first = xff.split(',')[0]?.trim();
      if (first) return first;
    }

    const realIp = headers.get('x-real-ip')?.trim();
    if (realIp) return realIp;

    return fallback;
  }

  return fallback;
}
