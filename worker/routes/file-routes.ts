import { apiRoutes } from '../../shared/api';
import { HttpError } from '../http';
import { decodePath, normalizeRel } from '../paths';
import { serveFile } from '../r2';
import { limitFile, requireMethod } from '../request';
import { resolveTarget } from '../targets';
import type { RouteContext } from './context';

export async function handleFileRoutes(c: RouteContext): Promise<Response | null> {
  const { request, env, pathname } = c;

  const prefix = `${apiRoutes.drive('public', 'files')}/`;
  if (pathname.startsWith(prefix)) {
    requireMethod(request, ['GET', 'HEAD']);
    await limitFile(request, env, c.ip);
    const path = normalizeRel(decodePath(pathname.slice(prefix.length)));
    if (!path) throw new HttpError(404, 'FILE_NOT_FOUND');
    const target = await resolveTarget(env, 'public', path);
    return serveFile(request, { backend: target.backend, prefix: target.prefix }, target.rel);
  }

  return null;
}
