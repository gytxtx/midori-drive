import { apiRoutes, type DeleteEntryResult, type UploadPart, type UploadSession } from '../../shared/api';
import { quotaExceeded } from '../accounts';
import { assertOrigin, requirePermission } from '../auth';
import { driveState } from '../drive-state';
import { HttpError, json } from '../http';
import { encoder, MAX_PARTS, PART_SIZE } from '../limits';
import {
  catalogMountPath,
  logicalCatalogPath,
  logicalMountPath,
  mountKeyPrefix,
  mountRelativePath,
  ROOT_MOUNT_NAME,
  splitMountPath,
} from '../mounts';
import { assertObjectName, baseName, keyFor, MAX_KEY_BYTES, normalizeRel, parentRel } from '../paths';
import { publishQueue } from '../publish';
import { abortMultipart, deleteEntry, makeFolder, uploadPart } from '../r2';
import { readJson, requireMethod } from '../request';
import { backendForMount } from '../storage-runtime';
import { requireUnreservedPath, requireWritablePath, resolvePrivateOwner, resolveTarget } from '../targets';
import { initUpload, uploadSessionView } from '../upload';
import { isUploadSessionId, requireUploadToken } from '../upload-token';
import type { RouteContext } from './context';

export async function handleTransferRoutes(c: RouteContext): Promise<Response | null> {
  const { request, env, url, pathname, space } = c;
  const uploadsPath = apiRoutes.drive(space, 'uploads');

  if (pathname === uploadsPath) {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    const account = await requirePermission(request, env, `${space}:upload`);
    return initUpload(c, account);
  }

  if (pathname.startsWith(`${uploadsPath}/`)) {
    const [token, action, partNumber, ...extra] = pathname.slice(uploadsPath.length + 1).split('/');
    if (!token || extra.length || (partNumber !== undefined && action !== 'parts')) throw new HttpError(404, 'NOT_FOUND');
    if (action === undefined) {
      requireMethod(request, ['GET', 'DELETE']);
      const account = await requirePermission(request, env, `${space}:upload`);
      if (request.method === 'DELETE') {
        assertOrigin(request, env);
        if (isUploadSessionId(token)) {
          const result = await driveState(env).abortUploadSession(token, space, account.id);
          if (result === 'missing') throw new HttpError(401, 'BAD_UPLOAD_TOKEN');
          return json({ ok: true }, { status: result === 'busy' ? 202 : 200 });
        }
        const { token: signed, mount } = await requireUploadToken(token, env, space, account.id, true, true);
        await abortMultipart(await backendForMount(env, mount), signed.k, signed.u);
        return json({ ok: true });
      }
      const { session } = await requireUploadToken(token, env, space, account.id);
      if (!session) throw new HttpError(404, 'NOT_FOUND');
      return json<UploadSession>(await uploadSessionView(env, session));
    }
    if (action === 'parts' && partNumber !== undefined) {
      requireMethod(request, ['PUT']);
      assertOrigin(request, env);
      const account = await requirePermission(request, env, `${space}:upload`);
      const { token: signed, mount, session } = await requireUploadToken(token, env, space, account.id);
      const number = Number(partNumber);
      if (!Number.isInteger(number) || number < 1 || number > MAX_PARTS) {
        throw new HttpError(400, 'BAD_PART');
      }
      const declared = Number(request.headers.get('content-length') ?? '0');
      if (!declared || declared > PART_SIZE + 4096) throw new HttpError(413, 'PART_TOO_LARGE');
      if (!request.body) throw new HttpError(400, 'BAD_PART');
      const body = request.body;
      const size = session?.size ?? signed.privateUpload?.size;
      if (size !== undefined) {
        const expected = Math.min(PART_SIZE, size - (number - 1) * PART_SIZE);
        if (expected <= 0 || declared !== expected) {
          throw new HttpError(400, 'BAD_PART_SIZE', '分片大小与上传时声明的文件大小不符。');
        }
      }
      const state = driveState(env);
      const claim = session && (await state.claimUploadWork(session.id, number));
      if (claim?.status === 'part') return json<UploadPart>(claim.part);
      if (claim?.status === 'missing') throw new HttpError(401, 'BAD_UPLOAD_TOKEN');
      if (claim && claim.status !== 'claimed') throw new HttpError(409, 'UPLOAD_BUSY', '上传正在处理，请稍后重试。');
      let part: Awaited<ReturnType<typeof uploadPart>>;
      try {
        const backend = await backendForMount(env, mount);
        const data = size === undefined ? body : body.pipeThrough(new FixedLengthStream(declared));
        part = await uploadPart(backend, signed.k, signed.u, number, data, declared);
      } catch (error) {
        if (session && claim?.status === 'claimed') {
          await state.releaseUploadWork(session.id, number, claim.claimId).catch(() => undefined);
        }
        throw error;
      }
      if (session && claim?.status === 'claimed' && !(await state.releaseUploadWork(session.id, number, claim.claimId, part))) {
        throw new HttpError(409, 'UPLOAD_BUSY', '上传正在处理，请稍后重试。');
      }
      return json<UploadPart>(part);
    }
    if (action === 'completion') {
      requireMethod(request, ['POST']);
      assertOrigin(request, env);
      const account = await requirePermission(request, env, `${space}:upload`);
      const { token: signed, mount, session } = await requireUploadToken(token, env, space, account.id);
      const state = driveState(env);
      const privateUpload = space === 'private' ? signed.privateUpload : undefined;
      const path = privateUpload
        ? logicalCatalogPath(privateUpload.path)
        : logicalMountPath(mount.name, signed.k.slice(mountKeyPrefix(mount).length));
      const claim = session && (await state.claimUploadWork(session.id, 0));
      if (claim?.status === 'completed') return json({ ok: true, path });
      if (claim?.status === 'missing') throw new HttpError(401, 'BAD_UPLOAD_TOKEN');
      if (claim && claim.status !== 'claimed') throw new HttpError(409, 'UPLOAD_BUSY', '上传正在处理，请稍后重试。');
      let terminal: 'completed' | 'aborted' | 'canceling' | undefined;
      try {
        const supplied = await readUploadParts(request, !session);
        const parts = session ? await state.uploadParts(session.id) : (supplied ?? []);
        if (session && supplied) {
          const confirmed = new Map(parts.map(({ partNumber, etag }) => [partNumber, etag]));
          if (
            supplied.length !== parts.length ||
            new Set(supplied.map(({ partNumber }) => partNumber)).size !== parts.length ||
            supplied.some(({ partNumber, etag }) => confirmed.get(partNumber) !== etag)
          ) {
            throw new HttpError(400, 'BAD_PARTS', '提交的分片与服务器已确认的分片不符。');
          }
        }
        const size = session?.size ?? privateUpload?.size;
        if (size !== undefined) {
          const count = Math.ceil(size / PART_SIZE);
          const numbers = new Set(parts.map(({ partNumber }) => partNumber));
          if (parts.length !== count || numbers.size !== count || parts.some(({ partNumber }) => partNumber > count)) {
            throw new HttpError(400, 'BAD_PARTS', '提交的分片与上传时声明的文件大小不符。');
          }
        }
        const result = privateUpload
          ? await state.completePrivateUpload({ ...privateUpload, objectKey: signed.k }, signed.u, parts, mount.prefixRevision)
          : (await publishQueue(env).completeUpload(
                mount.id,
                signed.k,
                signed.u,
                parts,
                mount.prefixRevision,
                signed.expectedVersion,
                signed.writeId,
              ))
            ? 'OK'
            : 'DESTINATION_CHANGED';
        if (result !== 'OK') {
          try {
            await abortMultipart(await backendForMount(env, mount), signed.k, signed.u);
            terminal = 'aborted';
          } catch (error) {
            terminal = 'canceling';
            console.error('Unable to abort the multipart upload for a rejected completion', signed.k, signed.u, error);
            await publishQueue(env)
              .queueMultipartAbort(mount.backendId, mount.id, signed.k, signed.u)
              .catch(() => undefined);
          }
          if (result === 'QUOTA_EXCEEDED') throw quotaExceeded();
          if (result === 'BAD_UPLOAD_TOKEN') throw new HttpError(401, result, '该上传需重新开始。');
          throw new HttpError(409, 'DESTINATION_CHANGED', '目标文件已变更。请重新上传并确认。');
        }
        terminal = 'completed';
        return json({ ok: true, path });
      } finally {
        if (session && claim?.status === 'claimed') await state.releaseUploadWork(session.id, 0, claim.claimId, terminal);
      }
    }
    throw new HttpError(404, 'NOT_FOUND');
  }

  if (pathname === apiRoutes.drive(space, 'directories')) {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    const account = await requirePermission(request, env, `${space}:manage`);
    const owner = space === 'private' ? await resolvePrivateOwner(env, account, url) : account;
    const body = await readJson<{ path?: string; name?: string }>(request);
    const dir = normalizeRel(body.path ?? '');
    const name = assertObjectName(String(body.name ?? ''));
    const { mount, rel: folder } = await requireWritablePath(env, space, dir);
    const rel = folder ? `${folder}/${name}` : name;
    if (!dir) await requireUnreservedPath(env, mount, rel);
    const prefix = mountKeyPrefix(mount, space === 'private' ? owner.username : undefined);
    if (space === 'private') {
      keyFor(prefix, rel, true);
      const result = await driveState(env).makePrivateFolder(owner.id, catalogMountPath(mount.name, rel), mount.id, mount.prefixRevision);
      if (result !== 'OK') throw new HttpError(409, result);
    } else {
      await makeFolder({ backend: await backendForMount(env, mount), prefix }, rel);
    }
    return json({ ok: true, path: logicalMountPath(mount.name, rel) });
  }

  if (space === 'private' && pathname === apiRoutes.drive('private', 'moves')) {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    const account = await requirePermission(request, env, 'private:manage');
    const owner = await resolvePrivateOwner(env, account, url);
    type MoveItem = { path?: string; name?: string; version?: string };
    const { files, directory, folder } = await readJson<{ files?: MoveItem[]; directory?: MoveItem; folder?: string }>(request);
    const items = directory === undefined ? files : [directory];
    if (
      typeof folder !== 'string' ||
      (directory !== undefined && (!directory || files !== undefined)) ||
      !Array.isArray(items) ||
      !items.length ||
      items.length > 100
    ) {
      throw new HttpError(400, 'BAD_REQUEST');
    }
    const dir = normalizeRel(folder);
    const { mount, rel: destinationFolder } = await requireWritablePath(env, 'private', dir);
    const reserved =
      mount.name === ROOT_MOUNT_NAME
        ? new Set((await driveState(env).listMounts('private', true)).map(({ name }) => name))
        : new Set<string>();
    const prefix = mountKeyPrefix(mount, owner.username);
    const resolveMove = (item: MoveItem) => {
      if (typeof item?.path !== 'string' || (item.name !== undefined && typeof item.name !== 'string')) {
        throw new HttpError(400, 'BAD_REQUEST');
      }
      const source = normalizeRel(item.path);
      if (!source) throw new HttpError(400, 'BAD_PATH');
      const sourceRel = mountRelativePath(mount.name, source);
      if (!sourceRel || reserved.has(splitMountPath(source)?.mountName ?? '')) {
        throw new HttpError(400, 'CROSS_MOUNT_MOVE', '暂不支持跨存储位置移动。');
      }
      const name = item.name === undefined ? baseName(source) : assertObjectName(item.name);
      const destination = destinationFolder ? `${destinationFolder}/${name}` : name;
      if (!dir && reserved.has(name)) throw new HttpError(409, 'ALREADY_EXISTS', '该路径已用于其他挂载。');
      return { sourceRel, destination };
    };
    const state = driveState(env);
    if (directory) {
      const { sourceRel, destination } = resolveMove(directory);
      const key = keyFor(prefix, destination, true);
      const result = await state.movePrivateDirectory(
        owner.id,
        {
          source: catalogMountPath(mount.name, sourceRel),
          destination: catalogMountPath(mount.name, destination),
          availableSuffixBytes: MAX_KEY_BYTES - encoder.encode(key).byteLength + 1,
        },
        mount.id,
        mount.prefixRevision,
      );
      if (result !== 'OK') throw new HttpError(result === 'FOLDER_NOT_FOUND' ? 404 : 409, result);
      return json({ ok: true });
    }
    const moves = items.map((file) => {
      if (typeof file?.version !== 'string' || !file.version) throw new HttpError(400, 'BAD_REQUEST');
      const { sourceRel, destination } = resolveMove(file);
      keyFor(prefix, destination);
      return {
        source: catalogMountPath(mount.name, sourceRel),
        destination: catalogMountPath(mount.name, destination),
        version: file.version,
      };
    });
    if (
      new Set(moves.map(({ source }) => source)).size !== moves.length ||
      new Set(moves.map(({ destination }) => destination)).size !== moves.length
    ) {
      throw new HttpError(400, 'BAD_REQUEST');
    }
    const result = await state.movePrivateFiles(owner.id, moves, mount.id, mount.prefixRevision);
    if (result !== 'OK') throw new HttpError(result === 'FOLDER_NOT_FOUND' ? 404 : 409, result);
    return json({ ok: true });
  }

  if (pathname === apiRoutes.drive(space, 'entries')) {
    requireMethod(request, ['DELETE']);
    assertOrigin(request, env);
    const actor = await requirePermission(request, env, `${space}:manage`);
    const owner = space === 'private' ? await resolvePrivateOwner(env, actor, url) : actor;
    const path = normalizeRel(url.searchParams.get('path') ?? '');
    const folder = url.searchParams.get('type') === 'folder';
    if (!path) throw new HttpError(400, 'BAD_PATH');
    if (space === 'private') {
      const { mount, rel } = await requireWritablePath(env, 'private', path);
      if (!rel) throw new HttpError(400, 'BAD_REQUEST', '不能删除存储位置本身。');
      const result = await driveState(env).deletePrivate(
        owner.id,
        catalogMountPath(mount.name, rel),
        folder,
        mount.id,
        mount.prefixRevision,
      );
      if (result !== 'OK') throw new HttpError(result === 'FILE_NOT_FOUND' ? 404 : 409, result);
      return json<DeleteEntryResult>({ ok: true, path, parent: parentRel(path) });
    }
    const target = await resolveTarget(env, space, path);
    if (!target.rel) throw new HttpError(400, 'BAD_REQUEST', '不能删除存储位置本身。');
    if (!target.mount.writable) throw new HttpError(403, 'MOUNT_READ_ONLY', '该存储位置为只读。');
    if (!folder) {
      const deleted = await publishQueue(env).deleteFile(target.mount.id, keyFor(target.prefix, target.rel), target.mount.prefixRevision);
      if (!deleted) throw new HttpError(404, 'FILE_NOT_FOUND');
    } else {
      await deleteEntry({ backend: target.backend, prefix: target.prefix }, target.rel, true);
    }
    return json<DeleteEntryResult>({ ok: true, path, parent: parentRel(path) });
  }

  return null;
}

async function readUploadParts(request: Request, required: boolean) {
  const body = await readJson<{ parts?: Array<{ partNumber?: number; etag?: string }> }>(request, { allowEmpty: !required });
  if (!required && body.parts === undefined) return null;
  const parts = body.parts ?? [];
  if (!Array.isArray(parts) || parts.length === 0 || parts.length > MAX_PARTS) throw new HttpError(400, 'BAD_PARTS');
  return parts.map((part) => {
    const partNumber = Number(part?.partNumber);
    const etag = String(part?.etag ?? '');
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > MAX_PARTS || !etag) throw new HttpError(400, 'BAD_PARTS');
    return { partNumber, etag };
  });
}
