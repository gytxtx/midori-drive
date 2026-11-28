import { HttpError, getCookie } from './http';
import { hexToBytes, signJson, timingSafeEqual, verifyJson } from './crypto';
import type { Env } from './types';

export const SESSION_COOKIE = 'md_session';
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

interface SessionPayload {
  typ: 'session';
  sub: string;
  exp: number;
}

export async function verifyPassword(env: Env, password: string): Promise<boolean> {
  const stored = env.ADMIN_PASSWORD_HASH;
  const [scheme, iterText, saltHex, hashHex] = stored.split(':');
  if (scheme !== 'pbkdf2-sha256' || !saltHex || !hashHex) return false;
  const iterations = Number(iterText);
  if (!Number.isFinite(iterations) || iterations < 1) return false;

  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(password),
    'PBKDF2',
    false,
    ['deriveBits'],
  );
  const bits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: hexToBytes(saltHex), iterations, hash: 'SHA-256' },
    key,
    256,
  );
  return timingSafeEqual(new Uint8Array(bits), hexToBytes(hashHex));
}

export async function createSession(env: Env, username: string): Promise<string> {
  return signJson(env.SESSION_SECRET, {
    typ: 'session',
    sub: username,
    exp: Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS,
  } satisfies SessionPayload);
}

export async function getSession(req: Request, env: Env): Promise<SessionPayload | null> {
  const payload = await verifyJson<SessionPayload>(env.SESSION_SECRET, getCookie(req, SESSION_COOKIE));
  if (!payload || payload.typ !== 'session') return null;
  if (!payload.exp || payload.exp < Math.floor(Date.now() / 1000)) return null;
  return payload;
}

export async function requireSession(req: Request, env: Env): Promise<SessionPayload> {
  const session = await getSession(req, env);
  if (!session) throw new HttpError(401, 'UNAUTHORIZED');
  return session;
}

export function assertOrigin(req: Request, env: Env): void {
  const origin = req.headers.get('origin');
  if (!origin) throw new HttpError(403, 'ORIGIN_REQUIRED');
  const allowed = env.ALLOWED_ORIGINS.split(',').map((item) => item.trim()).filter(Boolean);
  if (!allowed.includes(origin)) throw new HttpError(403, 'ORIGIN_NOT_ALLOWED');
}

export function requestOrigin(req: Request): string {
  return new URL(req.url).origin;
}
