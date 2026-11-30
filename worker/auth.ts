import { type Permission, permissionsForRole } from '../shared/access';
import { apiRoutes } from '../shared/api';
import { type Account, ADMIN_ACCOUNT_ID } from './accounts';
import { bytesToHex, hexToBytes, signJson, timingSafeEqual, verifyJson } from './crypto';
import { driveState } from './drive-state';
import { getCookie, HttpError } from './http';
import type { Env } from './types';

export const SESSION_COOKIE = 'md_session';
export const SESSION_TTL_SECONDS = 7 * 24 * 60 * 60;

/**
 * Iteration count for newly written hashes. The previous release used 10,000;
 * `parseHash` reads the count from every stored string, so old hashes keep
 * verifying after this changes. Bump deliberately (the hash string carries the
 * count) and keep it within what the login path can afford. Workers Web Crypto
 * rejects PBKDF2 iteration counts above 100,000.
 */
export const PBKDF2_ITERATIONS = 100_000;

/**
 * Replacement hashes computed by `verifyPassword` for legacy iteration counts,
 * waiting for the successful login to create a session. The login route
 * verifies first and calls `createSession` afterwards, so the upgrade is
 * applied there without ever persisting plaintext. Bounded because it only
 * lives for one request.
 */
const pendingPasswordUpgrades = new Map<string, string>();
const MAX_PENDING_UPGRADES = 32;

export const ACCOUNT_DISABLED_MESSAGE = '账号已被禁用，请联系管理员。';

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

/**
 * While a password reset is pending, only account self-service endpoints stay
 * reachable. Everything else must wait for the new password.
 */
const PASSWORD_CHANGE_ALLOWED_PATHS = new Set([
  apiRoutes.accountPassword,
  apiRoutes.session,
  apiRoutes.currentSession,
  apiRoutes.account,
  apiRoutes.accountSessions,
]);

export function passwordHashIterations(storedHash: string | null): number | null {
  if (!storedHash) return null;
  const [scheme, iterText, saltHex, hashHex, extra] = storedHash.split(':');
  if (scheme !== 'pbkdf2-sha256' || !saltHex || !hashHex || extra !== undefined) return null;
  const iterations = Number(iterText);
  return Number.isSafeInteger(iterations) && iterations > 0 ? iterations : null;
}

function parseHash(stored: string): { iterations: number; salt: Uint8Array; hash: Uint8Array } | null {
  const iterations = passwordHashIterations(stored);
  if (iterations === null || iterations > PBKDF2_ITERATIONS) return null;
  const [, , saltHex, hashHex] = stored.split(':');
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
  if (!storedHash || !parsed) {
    // Keep the cost similar for missing/invalid hashes so account existence is
    // not observable through response timing.
    await derive(password || 'invalid-password', new Uint8Array(16), PBKDF2_ITERATIONS);
    return false;
  }
  const candidate = await derive(password, parsed.salt, parsed.iterations);
  if (!timingSafeEqual(candidate, parsed.hash)) return false;
  if (parsed.iterations < PBKDF2_ITERATIONS) {
    // Compute the replacement while the plaintext is still available, but do
    // not write it here: a login that fails later (disabled account, rate
    // limit) must not rewrite credentials. `createSession` applies it.
    if (pendingPasswordUpgrades.size >= MAX_PENDING_UPGRADES) pendingPasswordUpgrades.clear();
    pendingPasswordUpgrades.set(storedHash, await hashPassword(password));
  }
  return true;
}

export async function hashPassword(password: string): Promise<string> {
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const hash = await derive(password, salt, PBKDF2_ITERATIONS);
  return `pbkdf2-sha256:${PBKDF2_ITERATIONS}:${bytesToHex(salt)}:${bytesToHex(hash)}`;
}

/**
 * Applies a hash upgrade prepared by `verifyPassword`. Login routes call
 * `createSession` only after every check passed, so this is exactly the point
 * where a legacy hash may be rewritten. `must_change_password` keeps its
 * current value and sessions are left alone.
 */
async function applyPendingPasswordUpgrade(env: Env, accountId: string): Promise<void> {
  if (pendingPasswordUpgrades.size === 0) return;
  try {
    const state = driveState(env);
    const account = await state.getAccount(accountId);
    const secret = account ? await state.getAccountWithSecret(account.username) : null;
    if (!secret?.passwordHash) return;
    const upgraded = pendingPasswordUpgrades.get(secret.passwordHash);
    if (!upgraded) return;
    await state.setAccountPassword(accountId, upgraded, secret.mustChangePassword);
    pendingPasswordUpgrades.delete(secret.passwordHash);
  } catch {
    // An opportunistic upgrade must never fail an otherwise valid login.
  }
}

export async function createSession(env: Env, accountId: string): Promise<string> {
  await applyPendingPasswordUpgrade(env, accountId);
  const id = crypto.randomUUID();
  const exp = Math.floor(Date.now() / 1000) + SESSION_TTL_SECONDS;
  await driveState(env).addSession(id, exp * 1000, accountId);
  return signJson(env.SESSION_SECRET, { typ: 'session-v3', id, sub: accountId, exp } satisfies SessionPayload);
}

/**
 * Resolves the session cookie and, when it cannot be honoured, reports whether
 * the underlying account is disabled so callers can tell "banned" apart from
 * "signed out". The extra account read only happens on the failure path.
 */
export async function getSessionInspection(req: Request, env: Env): Promise<{ session: Session | null; accountDisabled: boolean }> {
  const payload = await verifyJson<SessionPayload>(env.SESSION_SECRET, getCookie(req, SESSION_COOKIE));
  if (
    !payload?.id ||
    typeof payload.id !== 'string' ||
    typeof payload.sub !== 'string' ||
    !Number.isSafeInteger(payload.exp) ||
    payload.exp * 1000 <= Date.now()
  )
    return { session: null, accountDisabled: false };
  const accountId =
    payload.typ === 'session-v3'
      ? payload.sub
      : payload.typ === 'session-v2' && (payload.sub === env.ADMIN_USERNAME || payload.sub === ADMIN_ACCOUNT_ID)
        ? ADMIN_ACCOUNT_ID
        : null;
  if (!accountId) return { session: null, accountDisabled: false };
  const state = driveState(env);
  const account = await state.getSessionAccount(payload.id, accountId);
  if (account) return { session: { id: payload.id, exp: payload.exp, account }, accountDisabled: false };
  const owner = await state.getAccount(accountId);
  return { session: null, accountDisabled: owner?.status === 'disabled' };
}

export async function getSession(req: Request, env: Env): Promise<Session | null> {
  return (await getSessionInspection(req, env)).session;
}

export async function revokeSession(req: Request, env: Env): Promise<void> {
  const session = await getSession(req, env);
  if (session) await driveState(env).revokeSession(session.id);
}

export async function requireSession(req: Request, env: Env): Promise<Session> {
  const { session, accountDisabled } = await getSessionInspection(req, env);
  if (!session) {
    if (accountDisabled) throw new HttpError(403, 'ACCOUNT_DISABLED', ACCOUNT_DISABLED_MESSAGE);
    throw new HttpError(401, 'UNAUTHORIZED');
  }
  if (session.account.mustChangePassword && !PASSWORD_CHANGE_ALLOWED_PATHS.has(new URL(req.url).pathname)) {
    throw new HttpError(403, 'PASSWORD_CHANGE_REQUIRED', '管理员已重置你的密码，请先修改密码。');
  }
  return session;
}

export async function requirePermission(req: Request, env: Env, permission: Permission): Promise<Account> {
  const session = await requireSession(req, env);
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
