import { describe, expect, it } from 'vitest';
import {
  LIMITER_SHARDS,
  RateLimiter,
  shardFor,
  type RateLimitCheck,
} from '../../../worker/limiter';

function request(body: unknown): Request {
  return new Request('https://limiter.internal/', {
    method: 'POST',
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
}

function check(overrides: Partial<RateLimitCheck> = {}): RateLimitCheck {
  return { key: 'login:1.2.3.4', limit: 2, windowMs: 60_000, ...overrides };
}

describe('shardFor', () => {
  it('always returns a valid shard index', () => {
    for (const key of ['', 'a', 'login:1.2.3.4', '张三', 'x'.repeat(10_000)]) {
      const shard = shardFor(key);
      expect(Number.isInteger(shard)).toBe(true);
      expect(shard).toBeGreaterThanOrEqual(0);
      expect(shard).toBeLessThan(LIMITER_SHARDS);
    }
  });

  it('is deterministic', () => {
    expect(shardFor('same-key')).toBe(shardFor('same-key'));
    expect(shardFor('')).toBe(shardFor(''));
  });

  it('spreads typical keys across more than one shard', () => {
    const shards = new Set(
      Array.from({ length: 200 }, (_, index) => shardFor(`login:192.0.2.${index}`)),
    );
    expect(shards.size).toBeGreaterThan(1);
  });

  it('uses exactly 16 shards', () => {
    expect(LIMITER_SHARDS).toBe(16);
  });
});

describe('RateLimiter', () => {
  it('allows requests up to the limit and blocks the next one in the window', async () => {
    const limiter = new RateLimiter();
    await expect(limiter.fetch(request(check())).then((res) => res.json())).resolves.toEqual({ ok: true });
    await expect(limiter.fetch(request(check())).then((res) => res.json())).resolves.toEqual({ ok: true });
    await expect(limiter.fetch(request(check())).then((res) => res.json())).resolves.toEqual({ ok: false });
  });

  it('tracks each key independently', async () => {
    const limiter = new RateLimiter();
    const first = check({ key: 'a', limit: 1 });
    const second = check({ key: 'b', limit: 1 });
    expect(await (await limiter.fetch(request(first))).json()).toEqual({ ok: true });
    expect(await (await limiter.fetch(request(second))).json()).toEqual({ ok: true });
    expect(await (await limiter.fetch(request(first))).json()).toEqual({ ok: false });
  });

  it('treats limit 0 as always blocked and limit 1 as a single hit', async () => {
    const limiter = new RateLimiter();
    expect(await (await limiter.fetch(request(check({ key: 'zero', limit: 0 })))).json()).toEqual({ ok: false });
    expect(await (await limiter.fetch(request(check({ key: 'one', limit: 1 })))).json()).toEqual({ ok: true });
    expect(await (await limiter.fetch(request(check({ key: 'one', limit: 1 })))).json()).toEqual({ ok: false });
  });

  it('allows a new request once the window has elapsed', async () => {
    const limiter = new RateLimiter();
    const immediate = check({ key: 'expired', limit: 1, windowMs: 60_000 });
    const elapsed = check({ key: 'expired', limit: 1, windowMs: -1 });
    expect(await (await limiter.fetch(request(immediate))).json()).toEqual({ ok: true });
    expect(await (await limiter.fetch(request(immediate))).json()).toEqual({ ok: false });
    // A negative window makes the previous hit older than the window.
    expect(await (await limiter.fetch(request(elapsed))).json()).toEqual({ ok: true });
  });

  it('rejects non-JSON and malformed bodies with 400', async () => {
    const limiter = new RateLimiter();
    for (const body of ['not json', '[]', '{"key":""}', '{"key":"x","limit":"2","windowMs":1000}']) {
      const response = await limiter.fetch(request(body));
      expect(response.status).toBe(400);
      expect(await response.json()).toEqual({ ok: false, error: 'BAD_REQUEST' });
    }
  });

  it('currently throws on a JSON null body instead of returning 400', async () => {
    // Source note: `check` is only validated for truthy fields, so `null.key` throws.
    const limiter = new RateLimiter();
    await expect(limiter.fetch(request('null'))).rejects.toThrow(TypeError);
  });

  it('rejects missing or non-finite limits and windows', async () => {
    const limiter = new RateLimiter();
    for (const body of [
      check({ limit: Number.NaN }),
      check({ limit: Number.POSITIVE_INFINITY }),
      check({ windowMs: Number.NaN }),
      check({ windowMs: Number.NEGATIVE_INFINITY }),
      { key: 'x' },
    ]) {
      const response = await limiter.fetch(request(body));
      expect(response.status).toBe(400);
    }
  });

  it('does not consume quota for malformed requests', async () => {
    const limiter = new RateLimiter();
    await limiter.fetch(request('bad'));
    expect(await (await limiter.fetch(request(check({ limit: 1 })))).json()).toEqual({ ok: true });
  });
});
