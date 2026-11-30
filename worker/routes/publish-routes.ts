import { apiRoutes, type PublishPage } from '../../shared/api';
import { assertOrigin, requirePermission } from '../auth';
import { HttpError, json } from '../http';
import { assertObjectName, normalizeRel } from '../paths';
import { publishQueue } from '../publish';
import { readJson, recordCursor, requireMethod } from '../request';
import { isRecordId } from '../shares';
import type { RouteContext } from './context';

export async function handlePublishRoutes(c: RouteContext): Promise<Response | null> {
  const { request, env, pathname } = c;

  if (pathname === apiRoutes.publishJobs) {
    requireMethod(request, ['GET', 'POST']);
    const account = await requirePermission(request, env, 'publish:manage');
    const queue = publishQueue(env);
    if (request.method === 'GET') return json<PublishPage>(await queue.listJobs(recordCursor(c.url)));
    assertOrigin(request, env);
    const body = await readJson<{ source?: string; version?: string; folder?: string; name?: string; overwriteVersion?: string }>(request);
    const source = normalizeRel(String(body.source ?? ''));
    const folder = normalizeRel(String(body.folder ?? ''));
    const name = assertObjectName(String(body.name ?? ''));
    if (
      !source ||
      typeof body.version !== 'string' ||
      !body.version ||
      (body.overwriteVersion !== undefined && typeof body.overwriteVersion !== 'string')
    ) {
      throw new HttpError(400, 'BAD_REQUEST');
    }
    const destination = folder ? `${folder}/${name}` : name;
    const result = await queue.enqueue(source, body.version, destination, account.id, account.id, body.overwriteVersion);
    const status = result.error === 'DESTINATION_READ_ONLY' ? 403 : result.error ? 409 : 202;
    return json(result.error ? result : result.job, { status });
  }

  if (pathname.startsWith(`${apiRoutes.publishJobs}/`)) {
    const [id, action, ...extra] = pathname.slice(`${apiRoutes.publishJobs}/`.length).split('/');
    if (!isRecordId(id) || action !== 'retries' || extra.length) throw new HttpError(404, 'NOT_FOUND');
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    await requirePermission(request, env, 'publish:manage');
    const result = await publishQueue(env).retry(id);
    if (result !== 'OK') throw new HttpError(result === 'NOT_FOUND' ? 404 : 409, result);
    return json({ ok: true });
  }

  return null;
}
