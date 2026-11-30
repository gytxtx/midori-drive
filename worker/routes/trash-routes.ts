import { apiRoutes, type RestoreTrashInput, type TrashPage } from '../../shared/api';
import { assertOrigin, requirePermission } from '../auth';
import { driveState } from '../drive-state';
import { HttpError, json } from '../http';
import { LIST_LIMIT } from '../limits';
import { assertObjectName, normalizeRel, parentRel } from '../paths';
import { enforceLimit } from '../ratelimit';
import { readJson, recordCursor, requireMethod } from '../request';
import { resolvePrivateOwner } from '../targets';
import type { RouteContext } from './context';

export async function handleTrashRoutes(c: RouteContext): Promise<Response | null> {
  const { request, env, pathname, url } = c;
  const root = apiRoutes.privateTrash;
  if (pathname !== root && !pathname.startsWith(`${root}/`)) return null;

  const state = driveState(env);
  if (pathname === root) {
    requireMethod(request, ['GET', 'DELETE']);
    if (request.method === 'GET') {
      await enforceLimit(env, { binding: env.RL_LIST, key: `list:${c.ip}`, ...LIST_LIMIT });
      const owner = c.privateOwner!;
      return json<TrashPage>({ ...(await state.listPrivateTrash(owner.id, recordCursor(url))), owner: owner.username });
    }
    assertOrigin(request, env);
    const actor = await requirePermission(request, env, 'private:manage');
    const owner = await resolvePrivateOwner(env, actor, url);
    return json({ ok: true, pending: await state.clearPrivateTrash(owner.id) });
  }

  const [id, action, ...rest] = pathname.slice(root.length + 1).split('/');
  if (rest.length || action !== 'restore' || !/^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(id)) {
    throw new HttpError(404, 'NOT_FOUND');
  }
  requireMethod(request, ['POST']);
  assertOrigin(request, env);
  const actor = await requirePermission(request, env, 'private:manage');
  const owner = await resolvePrivateOwner(env, actor, url);
  const input = await readJson<RestoreTrashInput>(request, { allowEmpty: true });
  if ((input.folder !== undefined && typeof input.folder !== 'string') || (input.name !== undefined && typeof input.name !== 'string')) {
    throw new HttpError(400, 'BAD_REQUEST');
  }
  const path = await state.restorePrivateTrash(owner.id, id, {
    folder: input.folder === undefined ? undefined : normalizeRel(input.folder),
    name: input.name === undefined ? undefined : assertObjectName(input.name),
  });
  return json({ ok: true, path, parent: parentRel(path) });
}
