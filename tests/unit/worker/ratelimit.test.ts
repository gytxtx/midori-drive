import { describe, expect, it } from 'vitest';
import { enforceLimit } from '../../../worker/ratelimit';
import type { Env } from '../../../worker/types';

/**
 * `enforceLimit` keeps an in-isolate window before consulting the sharded
 * Durable Object. These tests force the DO call to fail so only the local
 * window is exercised.
 */
const offlineEnv = {
  LIMITER: {
    idFromName: () => ({}),
    get: () => {
      throw new Error('limiter unavailable');
    },
  },
} as unknown as Env;

function spec(key: string, overrides: { limit?: number; windowMs?: number } = {}) {
  return { binding: undefined, key, limit: 2, windowMs: 60_000, ...overrides };
}

describe('enforceLimit local window', () => {
  it('allows requests up to the limit and answers 429 with Retry-After after that', async () => {
    await expect(enforceLimit(offlineEnv, spec('unit:local:basic'))).resolves.toBeUndefined();
    await expect(enforceLimit(offlineEnv, spec('unit:local:basic'))).resolves.toBeUndefined();
    await expect(enforceLimit(offlineEnv, spec('unit:local:basic'))).rejects.toMatchObject({
      status: 429,
      code: 'RATE_LIMITED',
      extraHeaders: { 'retry-after': '60' },
    });
  });

  it('tracks each key independently', async () => {
    await enforceLimit(offlineEnv, spec('unit:local:first', { limit: 1 }));
    await enforceLimit(offlineEnv, spec('unit:local:second', { limit: 1 }));
    await expect(enforceLimit(offlineEnv, spec('unit:local:first', { limit: 1 }))).rejects.toMatchObject({
      status: 429,
    });
    await expect(enforceLimit(offlineEnv, spec('unit:local:second', { limit: 1 }))).rejects.toMatchObject({
      status: 429,
    });
  });

  it('allows a new request after the window has elapsed', async () => {
    await enforceLimit(offlineEnv, spec('unit:local:expiry', { limit: 1 }));
    await expect(enforceLimit(offlineEnv, spec('unit:local:expiry', { limit: 1 }))).rejects.toMatchObject({
      status: 429,
    });
    // A negative window makes the previous hit older than the window.
    await expect(enforceLimit(offlineEnv, spec('unit:local:expiry', { limit: 1, windowMs: -1 }))).resolves.toBeUndefined();
  });
});
