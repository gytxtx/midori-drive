import { HttpError } from './http';
import { DOWNLOAD_LIMIT, RANGE_LIMIT } from './limits';
import { enforceLimit } from './ratelimit';
import type { Env } from './types';

export async function readJson<T>(req: Request, { allowEmpty = false } = {}): Promise<T> {
  const text = await req.text();
  if (allowEmpty && !text) return {} as T;
  if (text.length > 1_000_000) throw new HttpError(413, 'BODY_TOO_LARGE');
  try {
    const value: unknown = JSON.parse(text);
    if (value === null || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected an object');
    return value as T;
  } catch {
    throw new HttpError(400, 'BAD_JSON');
  }
}

export function requireMethod(req: Request, methods: string[]): void {
  if (!methods.includes(req.method)) throw new HttpError(405, 'METHOD_NOT_ALLOWED');
}

export function recordCursor(url: URL): number | null {
  const raw = url.searchParams.get('before');
  if (raw === null) return null;
  const cursor = Number(raw);
  if (!Number.isSafeInteger(cursor) || cursor < 1) throw new HttpError(400, 'BAD_CURSOR');
  return cursor;
}

/** Applies the shared download/range limits to a file response. */
export async function limitFile(request: Request, env: Env, ip: string): Promise<void> {
  const hasRange = request.headers.has('range');
  await enforceLimit(env, {
    binding: hasRange ? env.RL_RANGE : env.RL_DOWNLOAD,
    key: `${hasRange ? 'range' : 'dl'}:${ip}`,
    ...(hasRange ? RANGE_LIMIT : DOWNLOAD_LIMIT),
  });
}
