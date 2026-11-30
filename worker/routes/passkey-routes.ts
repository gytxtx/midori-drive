import { permissionsForRole } from '../../shared/access';
import { apiRoutes } from '../../shared/api';
import { normalizeUsername } from '../accounts';
import { ACCOUNT_DISABLED_MESSAGE, assertOrigin, createSession, requirePermission, SESSION_COOKIE, SESSION_TTL_SECONDS } from '../auth';
import { driveState } from '../drive-state';
import { HttpError, json, serializeCookie } from '../http';
import { LOGIN_LIMIT, USER_LOGIN_LIMIT } from '../limits';
import { decodePath } from '../paths';
import { enforceLimit } from '../ratelimit';
import { readJson, requireMethod } from '../request';
import {
  authenticationOptions,
  clearChallengeCookie,
  deleteCredential,
  listCredentials,
  registrationOptions,
  verifyAuthentication,
  verifyRegistration,
} from '../webauthn';
import type { RouteContext } from './context';
import { accountPayload } from './shared';

export async function handlePasskeyRoutes(c: RouteContext): Promise<Response | null> {
  const { request, env, pathname } = c;

  if (pathname === apiRoutes.accountPasskeyChallenges) {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    const account = await requirePermission(request, env, 'passkeys:manage');
    await enforceLimit(env, { binding: env.RL_LOGIN, key: `pk:${c.ip}`, ...LOGIN_LIMIT });
    const existing = await listCredentials(env, account.id);
    const { options, cookie } = await registrationOptions(request, env, account, existing);
    return json({ options }, { headers: { 'set-cookie': cookie } });
  }

  if (pathname === apiRoutes.accountPasskeyRegistrations) {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    const account = await requirePermission(request, env, 'passkeys:manage');
    const body = await readJson<Parameters<typeof verifyRegistration>[3]>(request);
    try {
      const credential = await verifyRegistration(request, env, account, body);
      return json({ ok: true, id: credential.id, label: credential.label }, { headers: { 'set-cookie': clearChallengeCookie() } });
    } catch (error) {
      if (error instanceof HttpError) {
        error.extraHeaders = { ...error.extraHeaders, 'set-cookie': clearChallengeCookie() };
      }
      throw error;
    }
  }

  if (pathname === apiRoutes.authPasskeyChallenges) {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    await enforceLimit(env, { binding: env.RL_LOGIN, key: `login:${c.ip}`, ...LOGIN_LIMIT });
    const body = await readJson<{ username?: string }>(request);
    const username = normalizeUsername(String(body.username ?? ''));
    if (username) {
      await enforceLimit(env, { binding: env.RL_LOGIN, key: `login:u:${username}`, ...USER_LOGIN_LIMIT });
    }
    const account = username ? await driveState(env).getAccountByUsername(username) : null;
    if (account?.status !== 'active') throw new HttpError(400, 'NO_PASSKEYS', '该账号没有可用的通行密钥。');
    const { options, cookie } = await authenticationOptions(request, env, account.id);
    return json({ options }, { headers: { 'set-cookie': cookie } });
  }

  if (pathname === apiRoutes.authPasskeyVerifications) {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    await enforceLimit(env, { binding: env.RL_LOGIN, key: `login:${c.ip}`, ...LOGIN_LIMIT });
    const body = await readJson<Parameters<typeof verifyAuthentication>[2]>(request);
    const credential = await verifyAuthentication(request, env, body);
    const account = await driveState(env).getAccount(credential.accountId);
    if (!account) throw new HttpError(401, 'INVALID_CREDENTIALS');
    if (account.status !== 'active') throw new HttpError(403, 'ACCOUNT_DISABLED', ACCOUNT_DISABLED_MESSAGE);
    await driveState(env).updateLastLogin(account.id);
    const token = await createSession(env, account.id);
    const headers = new Headers();
    headers.append('set-cookie', serializeCookie(SESSION_COOKIE, token, { maxAge: SESSION_TTL_SECONDS }));
    headers.append('set-cookie', clearChallengeCookie());
    return json(
      { ok: true, ...accountPayload(account), permissions: permissionsForRole(account.role), label: credential.label },
      { headers },
    );
  }

  if (pathname.startsWith(`${apiRoutes.accountPasskeys}/`)) {
    requireMethod(request, ['DELETE']);
    assertOrigin(request, env);
    const account = await requirePermission(request, env, 'passkeys:manage');
    const id = decodePath(pathname.slice(`${apiRoutes.accountPasskeys}/`.length));
    if (!id) throw new HttpError(400, 'BAD_REQUEST');
    if (!(await deleteCredential(env, account.id, id))) {
      throw new HttpError(404, 'PASSKEY_NOT_FOUND', '通行密钥不存在。');
    }
    return json({ ok: true });
  }

  return null;
}
