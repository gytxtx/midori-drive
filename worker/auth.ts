import { permissionsForRole, type Permission } from '../shared/access';
import { ADMIN_ACCOUNT_ID, type Account } from './accounts';
import { HttpError, getCookie } from './http';
import { bytesToHex, hexToBytes, sha256, signJson, timingSafeEqual, verifyJson } from './crypto';
import { driveState } from './drive-state';
import type { Env } from './types';

export const SESSION_COOKIE = 'md_session';
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;
const encoder = new TextEncoder();

/** Changing ADMIN_PASSWORD_HASH changes this value and invalidates old sessions. */
async function credentialVersion(env: Env): Promise<string> {
  return bytesToHex(await sha256(encoder.encode(env.ADMIN_PASSWORD_HASH)));
}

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

export async function createSession(env: Env, accountId: string): Promise<string> {
  const id = crypto.randomUUID();
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  await driveState(env).addSession(id, exp * 1000, accountId, await credentialVersion(env));
  return signJson(env.SESSION_SECRET, { typ: 'session-v3', id, sub: accountId, exp } satisfies SessionPayload);
}

export async function getSession(req: Request, env: Env): Promise<Session | null> {
  const payload = await verifyJson<SessionPayload>(env.SESSION_SECRET, getCookie(req, SESSION_COOKIE));
  if (!payload?.id || typeof payload.id !== 'string' || typeof payload.sub !== 'string'
    || !Number.isSafeInteger(payload.exp) || payload.exp * 1000 <= Date.now()) return null;
  const accountId = payload.typ === 'session-v3'
    ? payload.sub
    : payload.typ === 'session-v2' && payload.sub === env.ADMIN_USERNAME
      ? ADMIN_ACCOUNT_ID
      : null;
  if (!accountId) return null;
  const account = await driveState(env).getSessionAccount(payload.id, accountId, await credentialVersion(env));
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
  const allowed = env.ALLOWED_ORIGINS.split(',').map((item) => item.trim()).filter(Boolean);
  if (!allowed.includes(origin)) throw new HttpError(403, 'ORIGIN_NOT_ALLOWED');
}
