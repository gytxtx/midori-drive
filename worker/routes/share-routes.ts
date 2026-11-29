import { assertOrigin, requirePermission } from '../auth';
import { driveState } from '../drive-state';
import { HttpError, json } from '../http';
import { LIST_LIMIT, LOGIN_LIMIT } from '../limits';
import { normalizeRel } from '../paths';
import { enforceLimit } from '../ratelimit';
import { limitFile, readJson, recordCursor, requireMethod } from '../request';
import { createShare, isRecordId, listShares, openShare, unlockShare } from '../shares';
import type { RouteContext } from './context';

export async function handleShareRoutes(c: RouteContext): Promise<Response | null> {
  const { request, env, pathname } = c;

  if (pathname.startsWith('/api/share/')) {
    const [id, resource, ...rest] = pathname.slice('/api/share/'.length).split('/');
    if (rest.length || !isRecordId(id) || (resource !== undefined && resource !== 'file' && resource !== 'unlock')) {
      throw new HttpError(404, 'LINK_UNAVAILABLE');
    }
    if (resource === 'unlock') {
      requireMethod(request, ['POST']);
      assertOrigin(request, env);
      await enforceLimit(env, { binding: env.RL_LOGIN, key: `share-unlock:${c.ip}`, limit: 20, windowMs: 60_000 });
      await enforceLimit(env, { binding: env.RL_LOGIN, key: `share-unlock:${id}:${c.ip}`, ...LOGIN_LIMIT });
      const { password } = await readJson<{ password?: string }>(request);
      if (typeof password !== 'string' || !password || password.length > 128) throw new HttpError(400, 'BAD_REQUEST');
      return json({ ok: true }, { headers: { 'set-cookie': await unlockShare(env, id, password) } });
    }
    if (resource === 'file') {
      requireMethod(request, ['GET', 'HEAD']);
      await limitFile(request, env, c.ip);
      return openShare(env, id, request, true);
    }
    requireMethod(request, ['GET']);
    await enforceLimit(env, { binding: env.RL_LIST, key: `list:${c.ip}`, ...LIST_LIMIT });
    return json({ file: await openShare(env, id, request) }, { headers: { 'x-robots-tag': 'noindex, nofollow' } });
  }

  if (pathname === '/api/shares') {
    requireMethod(request, ['GET', 'POST', 'DELETE']);
    const account = await requirePermission(request, env, 'shares:manage');
    if (request.method === 'GET') {
      // Each page costs up to 20 backend version checks, so bound repeated
      // listing per account instead of trusting the browser to poll politely.
      await enforceLimit(env, { binding: env.RL_LIST, key: `shares:${account.id}`, ...LIST_LIMIT });
      return json(await listShares(env, recordCursor(c.url), account));
    }
    assertOrigin(request, env);
    if (request.method === 'DELETE') {
      const { id } = await readJson<{ id?: string }>(request);
      if (typeof id !== 'string' || !isRecordId(id)) throw new HttpError(400, 'BAD_REQUEST');
      const ownerId = await driveState(env).shareOwner(id);
      if (!ownerId || (account.role !== 'administrator' && ownerId !== account.id)) {
        throw new HttpError(404, 'SHARE_NOT_FOUND', '分享不存在。');
      }
      if (!(await driveState(env).revokeShare(id, account.role === 'administrator' ? undefined : account.id))) {
        throw new HttpError(404, 'SHARE_NOT_FOUND', '分享不存在。');
      }
      return json({ ok: true });
    }
    const body = await readJson<{ path?: string; version?: string; days?: number; password?: string }>(request);
    const path = normalizeRel(String(body.path ?? ''));
    const days = body.days ?? 7;
    if (
      !path ||
      typeof body.version !== 'string' ||
      !body.version ||
      ![1, 7, 30].includes(days) ||
      (body.password !== undefined && (typeof body.password !== 'string' || body.password.length > 128))
    ) {
      throw new HttpError(400, 'BAD_REQUEST');
    }
    return json(await createShare(env, account.id, path, body.version, days, account.id, account.username, body.password), { status: 201 });
  }

  return null;
}
