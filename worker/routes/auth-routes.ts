import { permissionsForRole } from '../../shared/access';
import { apiRoutes, type SessionInfo } from '../../shared/api';
import { ADMIN_ACCOUNT_ID, assertDisplayName, assertPassword, assertUsername, normalizeUsername } from '../accounts';
import {
  ACCOUNT_DISABLED_MESSAGE,
  assertOrigin,
  createSession,
  getSessionInspection,
  hashPassword,
  PBKDF2_ITERATIONS,
  passwordHashIterations,
  requireSession,
  revokeSession,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
  verifyPassword,
} from '../auth';
import { driveState } from '../drive-state';
import { HttpError, json, serializeCookie } from '../http';
import { JOIN_LIMIT, LIST_LIMIT, LOGIN_LIMIT, USER_LOGIN_LIMIT } from '../limits';
import { enforceLimit } from '../ratelimit';
import { readJson, requireMethod } from '../request';
import { listCredentials } from '../webauthn';
import type { RouteContext } from './context';
import { accountPayload, inviteCodeHash } from './shared';

export async function handleAuthRoutes(c: RouteContext): Promise<Response | null> {
  const { request, env, pathname } = c;

  if (pathname === apiRoutes.sessions) {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    await enforceLimit(env, { binding: env.RL_LOGIN, key: `login:${c.ip}`, ...LOGIN_LIMIT });
    const body = await readJson<{ username?: string; password?: string }>(request);
    const username = normalizeUsername(String(body.username ?? ''));
    const password = String(body.password ?? '');
    if (username) {
      await enforceLimit(env, { binding: env.RL_LOGIN, key: `login:u:${username}`, ...USER_LOGIN_LIMIT });
    }
    const account = username ? await driveState(env).getAccountWithSecret(username) : null;
    const storedIterations = passwordHashIterations(account?.passwordHash ?? null);
    const bootstrapIterations = passwordHashIterations(env.ADMIN_PASSWORD_HASH);
    const recoverBootstrapPassword =
      account?.id === ADMIN_ACCOUNT_ID &&
      storedIterations !== null &&
      storedIterations !== PBKDF2_ITERATIONS &&
      bootstrapIterations !== null &&
      bootstrapIterations <= PBKDF2_ITERATIONS;
    const passwordOk = await verifyPassword(
      recoverBootstrapPassword ? env.ADMIN_PASSWORD_HASH : (account?.passwordHash ?? null),
      password || 'invalid-password',
    );
    if (!account || !passwordOk) {
      throw new HttpError(401, 'INVALID_CREDENTIALS', '用户名或密码不正确');
    }
    // Only revealed after the password checks out, so a disabled account cannot
    // be probed without its credentials.
    if (account.status !== 'active') {
      throw new HttpError(403, 'ACCOUNT_DISABLED', ACCOUNT_DISABLED_MESSAGE);
    }
    // The bootstrap credential migrates legacy or unsupported administrator hashes.
    if (recoverBootstrapPassword) {
      await driveState(env).setAccountPassword(account.id, await hashPassword(password), account.mustChangePassword);
    }
    await driveState(env).updateLastLogin(account.id);
    const token = await createSession(env, account.id);
    return json(
      {
        ok: true,
        ...accountPayload(account),
        permissions: permissionsForRole(account.role),
      },
      { headers: { 'set-cookie': serializeCookie(SESSION_COOKIE, token, { maxAge: SESSION_TTL_SECONDS }) } },
    );
  }

  if (pathname === apiRoutes.accounts) {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    await enforceLimit(env, { binding: env.RL_LOGIN, key: `join:${c.ip}`, ...JOIN_LIMIT });
    const body = await readJson<{
      code?: string;
      username?: string;
      password?: string;
      displayName?: string;
    }>(request);
    const code = String(body.code ?? '');
    if (!code || code.length > 200) throw new HttpError(400, 'INVITE_INVALID', '邀请链接无效或已过期。');
    const username = assertUsername(String(body.username ?? ''));
    const passwordHash = await hashPassword(assertPassword(String(body.password ?? '')));
    const displayName = assertDisplayName(body.displayName);
    const result = await driveState(env).redeemInvite(await inviteCodeHash(code), username, passwordHash, displayName);
    if ('error' in result) {
      if (result.error === 'USERNAME_TAKEN') throw new HttpError(409, 'USERNAME_TAKEN', '该用户名已被占用。');
      throw new HttpError(400, 'INVITE_INVALID', '邀请链接无效或已过期。');
    }
    await driveState(env).updateLastLogin(result.account.id);
    const token = await createSession(env, result.account.id);
    return json(
      { ok: true, ...accountPayload(result.account), permissions: permissionsForRole(result.account.role) },
      { status: 201, headers: { 'set-cookie': serializeCookie(SESSION_COOKIE, token, { maxAge: SESSION_TTL_SECONDS }) } },
    );
  }

  if (pathname === apiRoutes.currentSession) {
    requireMethod(request, ['DELETE']);
    assertOrigin(request, env);
    await revokeSession(request, env);
    return json({ ok: true }, { headers: { 'set-cookie': serializeCookie(SESSION_COOKIE, '', { maxAge: 0 }) } });
  }

  if (pathname === apiRoutes.session) {
    requireMethod(request, ['GET']);
    await enforceLimit(env, { binding: env.RL_LIST, key: `session:${c.ip}`, ...LIST_LIMIT });
    const { session, accountDisabled } = await getSessionInspection(request, env);
    if (!session) {
      return json<SessionInfo>(accountDisabled ? { authenticated: false, accountDisabled: true } : { authenticated: false });
    }
    const { account, exp } = session;
    const permissions = permissionsForRole(account.role);
    const credentials = await listCredentials(env, account.id);
    return json<SessionInfo>({
      authenticated: true,
      ...accountPayload(account),
      permissions,
      expiresAt: exp * 1000,
      passkeys: credentials.map((item) => ({ id: item.id, label: item.label, createdAt: item.createdAt })),
    });
  }

  if (pathname === apiRoutes.accountPassword) {
    requireMethod(request, ['PUT']);
    assertOrigin(request, env);
    const session = await requireSession(request, env);
    await enforceLimit(env, { binding: env.RL_LOGIN, key: `password:${c.ip}`, ...LOGIN_LIMIT });
    await enforceLimit(env, { binding: env.RL_LOGIN, key: `password:u:${session.account.id}`, ...USER_LOGIN_LIMIT });
    const body = await readJson<{ currentPassword?: string; newPassword?: string }>(request);
    const secret = await driveState(env).getAccountWithSecret(session.account.username);
    const current = String(body.currentPassword ?? '');
    if (!secret || !(await verifyPassword(secret.passwordHash, current || 'invalid-password'))) {
      throw new HttpError(403, 'WRONG_PASSWORD', '当前密码不正确。');
    }
    const next = assertPassword(String(body.newPassword ?? ''));
    await driveState(env).setAccountPassword(session.account.id, await hashPassword(next), false);
    await driveState(env).revokeAccountSessions(session.account.id, session.id);
    return json({ ok: true });
  }

  if (pathname === apiRoutes.account) {
    requireMethod(request, ['PUT']);
    assertOrigin(request, env);
    const session = await requireSession(request, env);
    const body = await readJson<{ displayName?: string | null }>(request);
    const displayName = assertDisplayName(body.displayName ?? undefined);
    await driveState(env).setAccountDisplayName(session.account.id, displayName);
    return json(accountPayload((await driveState(env).getAccount(session.account.id))!));
  }

  if (pathname === apiRoutes.accountSessions) {
    requireMethod(request, ['DELETE']);
    assertOrigin(request, env);
    const session = await requireSession(request, env);
    await driveState(env).revokeAccountSessions(session.account.id, session.id);
    return json({ ok: true });
  }

  return null;
}
