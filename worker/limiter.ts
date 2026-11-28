export interface RateLimitCheck {
  key: string;
  limit: number;
  windowMs: number;
}

export const LIMITER_SHARDS = 16;

export function shardFor(key: string): number {
  let hash = 2166136261;
  for (let i = 0; i < key.length; i += 1) {
    hash ^= key.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0) % LIMITER_SHARDS;
}

/**
 * One Durable Object per shard. Windows live in memory; an idle object is
 * evicted and starts empty, which is fine because no requests are in flight.
 */
export class RateLimiter {
  private hits = new Map<string, number[]>();

  async fetch(request: Request): Promise<Response> {
    let check: RateLimitCheck;
    try {
      check = (await request.json()) as RateLimitCheck;
    } catch {
      return Response.json({ ok: false, error: 'BAD_REQUEST' }, { status: 400 });
    }
    if (!check.key || !Number.isFinite(check.limit) || !Number.isFinite(check.windowMs)) {
      return Response.json({ ok: false, error: 'BAD_REQUEST' }, { status: 400 });
    }

    const now = Date.now();
    let window = this.hits.get(check.key);
    if (!window) {
      if (this.hits.size >= 20_000) this.hits.clear();
      window = [];
      this.hits.set(check.key, window);
    }
    while (window.length > 0 && now - window[0] > check.windowMs) window.shift();

    const ok = window.length < check.limit;
    if (ok) window.push(now);
    return Response.json({ ok });
  }
}
