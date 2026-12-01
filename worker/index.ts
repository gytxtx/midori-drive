import { apiRoutes, type Space } from '../shared/api';
import type { Account } from './accounts';
import { requirePermission } from './auth';
import { privateDownloadUrl } from './direct-download';
import { driveState } from './drive-state';
import { errorResponse, HttpError, withSecurityHeaders } from './http';
import { catalogMountPath } from './mounts';
import { decodePath, normalizeRel } from './paths';
import { serveObject } from './r2';
import { clientIp } from './ratelimit';
import { limitFile, requireMethod } from './request';
import { handleAdminRoutes } from './routes/admin-routes';
import { handleAuthRoutes } from './routes/auth-routes';
import { handleBrowseRoutes } from './routes/browse-routes';
import type { RouteContext } from './routes/context';
import { handleFileRoutes } from './routes/file-routes';
import { handlePasskeyRoutes } from './routes/passkey-routes';
import { handlePublishRoutes } from './routes/publish-routes';
import { handleShareRoutes } from './routes/share-routes';
import { handleTransferRoutes } from './routes/transfer-routes';
import { handleTrashRoutes } from './routes/trash-routes';
import { backendForMount } from './storage-runtime';
import { requireLocatedPath, resolvePrivateOwner } from './targets';
import type { Env } from './types';

export { DriveState } from './drive-state';
export { RateLimiter } from './limiter';
export { PublishQueue } from './publish';

const privatePrefix = apiRoutes.drive('private', '');
const privateFilesPrefix = apiRoutes.drive('private', 'files/');
const privateReadPaths = new Set([
  apiRoutes.drive('private', 'entries'),
  apiRoutes.drive('private', 'search'),
  apiRoutes.drive('private', 'statistics'),
  apiRoutes.drive('private', 'readme'),
  apiRoutes.privateTrash,
]);

function bypassesPrivateReadGate(pathname: string, method: string): boolean {
  if (pathname === apiRoutes.drive('private', 'directories') || pathname === apiRoutes.drive('private', 'moves')) return method === 'POST';
  if (pathname === apiRoutes.drive('private', 'entries')) return method === 'DELETE';
  if (pathname === apiRoutes.privateTrash) return method === 'DELETE';
  if (pathname.startsWith(`${apiRoutes.privateTrash}/`)) return method === 'POST';
  const uploads = apiRoutes.drive('private', 'uploads');
  return pathname === uploads || pathname.startsWith(`${uploads}/`);
}

const routeHandlers = [
  handleShareRoutes,
  handlePublishRoutes,
  handleBrowseRoutes,
  handleFileRoutes,
  handleAuthRoutes,
  handleAdminRoutes,
  handlePasskeyRoutes,
  handleTransferRoutes,
  handleTrashRoutes,
];

async function handle(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const ip = clientIp(request);
  const space: Space = url.pathname.startsWith(privatePrefix) ? 'private' : 'public';
  const pathname = url.pathname;

  let privateOwner: Account | undefined;
  if (space === 'private' && !bypassesPrivateReadGate(pathname, request.method)) {
    const actor = await requirePermission(request, env, 'private:read');
    const owner = await resolvePrivateOwner(env, actor, url);
    privateOwner = owner;
    if (pathname.startsWith(privateFilesPrefix)) {
      requireMethod(request, ['GET', 'HEAD']);
      await limitFile(request, env, ip);
      const path = normalizeRel(decodePath(pathname.slice(privateFilesPrefix.length)));
      const { mount, rel } = await requireLocatedPath(env, 'private', path);
      const file = rel ? await driveState(env).privateFile(owner.id, catalogMountPath(mount.name, rel)) : null;
      if (!file || file.mountId !== mount.id) throw new HttpError(404, 'FILE_NOT_FOUND');
      const backend = await backendForMount(env, mount);
      return serveObject(request, backend, file.objectKey, path, 'private', file.version, privateDownloadUrl(env, mount, backend));
    }
    if (!privateReadPaths.has(pathname)) throw new HttpError(404, 'NOT_FOUND');
  }

  const c: RouteContext = { request, env, ctx, url, ip, space, pathname, privateOwner };
  for (const route of routeHandlers) {
    const response = await route(c);
    if (response) return response;
  }

  if (pathname.startsWith('/api/')) throw new HttpError(404, 'NOT_FOUND');
  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      return withSecurityHeaders(await handle(request, env, ctx));
    } catch (error) {
      return withSecurityHeaders(errorResponse(error));
    }
  },

  async scheduled(controller: ScheduledController, env: Env, ctx: ExecutionContext): Promise<void> {
    const now = Math.max(Date.now(), controller.scheduledTime);
    ctx.waitUntil(Promise.all([env.DRIVE_STATE.getByName('owner').cleanup(now), env.PUBLISH_QUEUE.getByName('public').cleanup(now)]));
  },
} satisfies ExportedHandler<Env>;
