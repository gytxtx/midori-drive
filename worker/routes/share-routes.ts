import { apiRoutes, type SharePage } from '../../shared/api';
import { assertOrigin, requirePermission } from '../auth';
import { driveState } from '../drive-state';
import { HttpError, json } from '../http';
import { LIST_LIMIT, LOGIN_LIMIT } from '../limits';
import { normalizeRel } from '../paths';
import { enforceLimit } from '../ratelimit';
import { limitFile, readJson, recordCursor, requireMethod } from '../request';
import { createShare, downloadShare, isRecordId, listDirectoryShare, listShares, openShare, unlockShare } from '../shares';
import type { RouteContext } from './context';

const noIndex = { 'x-robots-tag': 'noindex, nofollow' };

export async function handleShareRoutes(c: RouteContext): Promise<Response | null> {
  const { request, env, pathname, url } = c;

  if (pathname.startsWith(`${apiRoutes.shares}/`)) {
    const [id, resource, ...rest] = pathname.slice(`${apiRoutes.shares}/`.length).split('/');
    if (rest.length || !isRecordId(id) || (resource !== undefined && !['content', 'entries', 'unlock'].includes(resource))) {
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
    if (resource === 'content') {
      requireMethod(request, ['GET', 'HEAD']);
      await limitFile(request, env, c.ip);
      return downloadShare(env, id, request, url.searchParams.get('path'));
    }
    if (resource === 'entries') {
      requireMethod(request, ['GET']);
      await enforceLimit(env, { binding: env.RL_LIST, key: `list:${c.ip}`, ...LIST_LIMIT });
      return json(await listDirectoryShare(env, id, request, url.searchParams), { headers: noIndex });
    }
    if (request.method === 'DELETE') {
      assertOrigin(request, env);
      const account = await requirePermission(request, env, 'shares:manage');
      const ownerId = await driveState(env).shareOwner(id);
      if (!ownerId || (account.role !== 'administrator' && ownerId !== account.id)) {
        throw new HttpError(404, 'SHARE_NOT_FOUND', '分享不存在。');
      }
      if (!(await driveState(env).revokeShare(id, account.role === 'administrator' ? undefined : account.id))) {
        throw new HttpError(404, 'SHARE_NOT_FOUND', '分享不存在。');
      }
      return json({ ok: true });
    }
    requireMethod(request, ['GET']);
    await enforceLimit(env, { binding: env.RL_LIST, key: `list:${c.ip}`, ...LIST_LIMIT });
    return json(await openShare(env, id, request), { headers: noIndex });
  }

  if (pathname === apiRoutes.shares) {
    requireMethod(request, ['GET', 'POST']);
    const account = await requirePermission(request, env, 'shares:manage');
    if (request.method === 'GET') {
      await enforceLimit(env, { binding: env.RL_LIST, key: `shares:${account.id}`, ...LIST_LIMIT });
      return json<SharePage>(await listShares(env, recordCursor(c.url), account));
    }
    assertOrigin(request, env);
    const body = await readJson<{ kind?: string; path?: string; version?: string; days?: number; password?: string }>(request);
    const path = typeof body.path === 'string' ? normalizeRel(body.path) : '';
    const days = body.days ?? 7;
    if (
      !path ||
      (body.kind !== undefined && body.kind !== 'file' && body.kind !== 'directory') ||
      ![1, 7, 30].includes(days) ||
      (body.password !== undefined && (typeof body.password !== 'string' || body.password.length > 128))
    ) {
      throw new HttpError(400, 'BAD_REQUEST');
    }
    const input = { path, days, password: body.password };
    if (body.kind === 'directory') return json(await createShare(env, account, { ...input, kind: 'directory' }), { status: 201 });
    if (typeof body.version !== 'string' || !body.version) throw new HttpError(400, 'BAD_REQUEST');
    return json(await createShare(env, account, { ...input, version: body.version }), { status: 201 });
  }

  return null;
}
