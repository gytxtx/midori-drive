import { HttpError } from './http';
import { shardFor } from './limiter';
import type { Env, RateLimitBinding } from './types';

interface WindowState {
  hits: number[];
}

const windows = new Map<string, WindowState>();
const MAX_KEYS = 5000;

export interface LimitSpec {
  binding: RateLimitBinding | undefined;
  key: string;
  limit: number;
  windowMs: number;
}

function localAllow(key: string, limit: number, windowMs: number): boolean {
  const now = Date.now();
  let state = windows.get(key);
  if (!state) {
    if (windows.size >= MAX_KEYS) windows.clear();
    state = { hits: [] };
    windows.set(key, state);
  }
  while (state.hits.length > 0 && now - state.hits[0] > windowMs) state.hits.shift();
  if (state.hits.length >= limit) return false;
  state.hits.push(now);
  return true;
}

function tooMany(): HttpError {
  return new HttpError(429, 'RATE_LIMITED', 'too many requests', { 'retry-after': '60' });
}

async function checkBinding(binding: RateLimitBinding, key: string): Promise<boolean> {
  try {
    const { success } = await binding.limit({ key });
    return success;
  } catch {
    return true;
  }
}

/**
 * Exact-ish per-IP limiting through sharded Durable Objects, with the platform
 * rate limiting binding as a fallback if the Durable Object call fails.
 */
export async function enforceLimit(env: Env, spec: LimitSpec): Promise<void> {
  if (!localAllow(spec.key, spec.limit, spec.windowMs)) throw tooMany();

  try {
    const stub = env.LIMITER.get(env.LIMITER.idFromName(`shard-${shardFor(spec.key)}`));
    const response = await stub.fetch('https://limiter/check', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ key: spec.key, limit: spec.limit, windowMs: spec.windowMs }),
    });
    const result = (await response.json()) as { ok?: boolean };
    if (!result.ok) throw tooMany();
  } catch (error) {
    if (error instanceof HttpError) throw error;
    if (spec.binding) {
      const allowed = await checkBinding(spec.binding, spec.key);
      if (!allowed) throw tooMany();
    }
  }
}

export function clientIp(req: Request): string {
  return req.headers.get('cf-connecting-ip') ?? 'unknown';
}
