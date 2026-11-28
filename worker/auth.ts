import { type Permission, permissionsForRole } from '../shared/access';
import { type Account, ADMIN_ACCOUNT_ID } from './accounts';
import { bytesToHex, hexToBytes, signJson, timingSafeEqual, verifyJson } from './crypto';
import { driveState } from './drive-state';
import { getCookie, HttpError } from './http';
import type { Env } from './types';

export const SESSION_COOKIE = 'md_session';
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const PBKDF2_ITERATIONS = 10_000;

interface SessionPayload {
  typ: 'session-v2' | 'session-v3';
  id: string;
  sub: string;
  exp: number;
}

interface Session {
  id: string;
  account: Account;
  exp: number;
}

function parseHash(stored: string): { iterations: number; salt: Uint8Array; hash: Uint8Array } | null {
  const [scheme, iterText, saltHex, hashHex] = stored.split(':');
  if (scheme !== 'pbkdf2-sha256' || !saltHex || !hashHex) return null;
  const iterations = Number(iterText);
  if (!Number.isFinite(iterations) || iterations < 1) return null;
  try {
    return { iterations, salt: hexToBytes(saltHex), hash: hexToBytes(hashHex) };
  } catch {
    return null;
  }
}

async function derive(password: string, salt: Uint8Array, iterations: number): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', new TextEncoder().encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations, hash: 'SHA-256' }, key, 256);
  return new Uint8Array(bits);
}

export async function verifyPassword(storedHash: string | null, password: string): Promise<boolean> {
  const parsed = storedHash ? parseHash(storedHash) : null;
  if (!parsed) {
    // Keep the cost similar for missing/invalid hashes so account existence is
    // not observable through response timing.
    await derive(password || 'invalid-password', new Uint8Array(16), PBKDF2_ITERATIONS);
    return false;
  }
  const candidate = await derive(password, parsed.salt, parsed.iterations);
  return timingSafeEqual(candidate, parsed.hash);
}

export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const hash = await derive(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2-sha256:${PBKDF2_ITERATIONS}:${bytesToHex(salt)}:${bytesToHex(hash)}`;
}

export async function createSession(env: Env, accountId: string): Promise<string> {
  const id = crypto.randomUUID();
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  await driveState(env).addSession(id, exp * 1000, accountId);
  return signJson(env.SESSION_SECRET, { typ: 'session-v3', id, sub: accountId, exp } satisfies SessionPayload);
}

export async function getSession(req: Request, env: Env): Promise<Session | null> {
  const payload = await verifyJson<SessionPayload>(env.SESSION_SECRET, getCookie(req, SESSION_COOKIE));
  if (
    !payload?.id ||
    typeof payload.id !== 'string' ||
    typeof payload.sub !== 'string' ||
    !Number.isSafeInteger(payload.exp) ||
    payload.exp * 1000 <= Date.now()
  )
    return null;
  const accountId =
    payload.typ === 'session-v3'
      ? payload.sub
      : payload.typ === 'session-v2' && (payload.sub === env.ADMIN_USERNAME || payload.sub === ADMIN_ACCOUNT_ID)
        ? ADMIN_ACCOUNT_ID
        : null;
  if (!accountId) return null;
  const account = await driveState(env).getSessionAccount(payload.id, accountId);
  return account ? { id: payload.id, exp: payload.exp, account } : null;
}

export async function revokeSession(req: Request, env: Env): Promise<void> {
  const session = await getSession(req, env);
  if (session) await driveState(env).revokeSession(session.id);
}

export async function requirePermission(req: Request, env: Env, permission: Permission): Promise<Account> {
  const session = await getSession(req, env);
  if (!session) throw new HttpError(401, 'UNAUTHORIZED');
  if (!permissionsForRole(session.account.role).includes(permission)) {
    throw new HttpError(403, 'FORBIDDEN', '当前账号没有此操作的权限。');
  }
  return session.account;
}

export function assertOrigin(req: Request, env: Env): void {
  const origin = req.headers.get('origin');
  if (!origin) throw new HttpError(403, 'ORIGIN_REQUIRED');
  const allowed = env.ALLOWED_ORIGINS.split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  if (!allowed.includes(origin)) throw new HttpError(403, 'ORIGIN_NOT_ALLOWED');
}
