import type { Entry, FileEntry, FolderEntry } from '../shared/browse';
import type { ObjectBody, ObjectMeta, PutOptions, StorageBackend } from './backends/types';
import { HttpError, notADirectory } from './http';
import { baseName, keyFor, normalizeRel, parentRel } from './paths';

export type Space = 'public' | 'private';

/** A backend plus the key prefix that represents a logical tree. */
export interface StorageRef {
  backend: StorageBackend;
  prefix: string;
}

export function headFile(storage: StorageRef, path: string): Promise<ObjectMeta | null> {
  return storage.backend.head(keyFor(storage.prefix, path));
}

export async function hasFileAncestor(storage: StorageRef, path: string): Promise<boolean> {
  for (let parent = parentRel(path); parent; parent = parentRel(parent)) {
    if (await headFile(storage, parent)) return true;
  }
  return false;
}

export type { Entry, FileEntry, FolderEntry } from '../shared/browse';

const MIME: Record<string, string> = {
  apk: 'application/vnd.android.package-archive',
  rar: 'application/vnd.rar',
  zip: 'application/zip',
  '7z': 'application/x-7z-compressed',
  mp4: 'video/mp4',
  mkv: 'video/x-matroska',
  webm: 'video/webm',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  flac: 'audio/flac',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  png: 'image/png',
  gif: 'image/gif',
  webp: 'image/webp',
  avif: 'image/avif',
  svg: 'image/svg+xml',
  pdf: 'application/pdf',
  txt: 'text/plain; charset=utf-8',
  md: 'text/markdown; charset=utf-8',
  xml: 'application/xml',
  json: 'application/json',
  ass: 'text/plain; charset=utf-8',
  srt: 'text/plain; charset=utf-8',
  vtt: 'text/vtt',
  csv: 'text/csv; charset=utf-8',
};

export function guessContentType(name: string): string {
  const ext = name.split('.').pop()?.toLowerCase() ?? '';
  return MIME[ext] ?? 'application/octet-stream';
}

export function toFileEntry(rel: string, object: ObjectMeta): FileEntry {
  const metadataType = object.contentType;
  return {
    type: 'file',
    name: baseName(rel),
    size: object.size,
    modified: object.uploaded.toISOString(),
    contentType: !metadataType || metadataType === 'application/octet-stream' ? guessContentType(rel) : metadataType,
  };
}

export async function searchFilePage(storage: StorageRef, folder: string, matches: (name: string) => boolean, cursor: string | undefined) {
  const prefix = keyFor(storage.prefix, folder, true);
  const result = await storage.backend.list({ prefix, cursor, limit: 1_000 });
  const files: Array<FileEntry & { path: string }> = [];
  for (const object of result.objects) {
    if (!object.key.startsWith(prefix) || object.key.endsWith('/')) continue;
    const path = object.key.slice(storage.prefix.length);
    try {
      if (normalizeRel(path) !== path || !matches(baseName(path))) continue;
    } catch (error) {
      if (error instanceof HttpError) continue;
      throw error;
    }
    files.push({ ...toFileEntry(path, object), path });
  }
  return { files, cursor: result.cursor };
}

export async function listDir(env: StorageRef, rel: string, cursor: string | null): Promise<{ entries: Entry[]; cursor: string | null }> {
  const prefix = keyFor(env.prefix, rel, true);
  const result = await env.backend.list({
    prefix,
    delimiter: '/',
    limit: 500,
    cursor: cursor ?? undefined,
  });
  // An existing folder prefix (including a folder marker) remains browsable.
  if (rel && !cursor && !result.cursor && !result.objects.length && !result.prefixes.length && (await headFile(env, rel))) {
    throw notADirectory();
  }

  const folders: FolderEntry[] = result.prefixes
    .map((item) => item.slice(prefix.length).replace(/\/$/, ''))
    .filter(Boolean)
    .map((name) => ({ type: 'folder', name }));

  const files: FileEntry[] = result.objects
    .filter((object) => object.key !== prefix && !object.key.endsWith('/'))
    .map((object) => toFileEntry(object.key.slice(prefix.length), object));

  return { entries: [...folders, ...files], cursor: result.cursor };
}

export function parseRange(header: string | null, size: number): { offset: number; length: number } | null {
  if (!header) return null;
  const match = /^bytes=(\d*)-(\d*)$/.exec(header.trim());
  if (!match) return null;
  const startText = match[1];
  const endText = match[2];
  if (startText === '' && endText === '') return null;

  if (startText === '') {
    const suffix = Number(endText);
    if (!Number.isFinite(suffix) || suffix <= 0) return { offset: size, length: 0 };
    const length = Math.min(suffix, size);
    return { offset: size - length, length };
  }

  const start = Number(startText);
  if (!Number.isFinite(start) || start >= size) return { offset: size, length: 0 };
  const end = endText === '' ? size - 1 : Math.min(Number(endText), size - 1);
  if (!Number.isFinite(end) || end < start) return { offset: size, length: 0 };
  return { offset: start, length: end - start + 1 };
}

export function contentDisposition(name: string, inline: boolean): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

const SAFE_INLINE_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/gif',
  'image/webp',
  'image/avif',
  'image/svg+xml',
  'image/bmp',
  'image/x-icon',
  'image/vnd.microsoft.icon',
  'image/apng',
  'application/pdf',
  'application/json',
  'text/plain',
  'text/markdown',
  'text/csv',
  'text/vtt',
]);

function ensureFileVersion(object: ObjectBody | null, revision: string): ObjectBody {
  if (object?.meta.revision === revision) return object;
  if (object) void object.body.cancel();
  throw new HttpError(404, 'FILE_NOT_FOUND');
}

export function serveFile(req: Request, env: StorageRef, rel: string): Promise<Response> {
  return serveObject(req, env.backend, keyFor(env.prefix, rel), rel, 'public');
}

export async function serveObject(
  req: Request,
  backend: StorageBackend,
  key: string,
  rel: string,
  space: Space,
  revision?: string,
  downloadUrl?: (head: ObjectMeta, disposition: string) => Promise<string | null>,
): Promise<Response> {
  const head = await backend.head(key);
  if (!head || (revision !== undefined && head.revision !== revision)) throw new HttpError(404, 'FILE_NOT_FOUND');

  const name = baseName(rel);
  const metadataType = head.contentType;
  const contentType = !metadataType || metadataType === 'application/octet-stream' ? guessContentType(rel) : metadataType;
  const mime = contentType.split(';')[0].trim().toLowerCase();
  const safeInline = /^(?:audio|video)\/[a-z0-9.+-]+$/.test(mime) || SAFE_INLINE_TYPES.has(mime);
  const previewRequested = new URL(req.url).searchParams.get('inline') === '1';
  const disposition = contentDisposition(name, safeInline && previewRequested);
  const framePolicy = "default-src 'none'; frame-ancestors 'self'; base-uri 'none'; form-action 'none'";
  const csp = mime === 'image/svg+xml' ? `sandbox; ${framePolicy}; style-src 'unsafe-inline'` : framePolicy;

  const baseHeaders = new Headers({
    'content-type': contentType,
    'accept-ranges': 'bytes',
    etag: head.etag,
    'last-modified': head.uploaded.toUTCString(),
    'content-disposition': disposition,
    'cache-control': space === 'public' ? 'public, max-age=300' : 'private, no-store',
    ...(space === 'private'
      ? {
          'x-robots-tag': 'noindex, nofollow',
          'cross-origin-resource-policy': 'same-origin',
        }
      : {}),
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'SAMEORIGIN',
    'content-security-policy': csp,
  });

  if (req.headers.get('if-none-match') === head.etag) {
    return new Response(null, { status: 304, headers: baseHeaders });
  }

  if (req.method === 'HEAD') {
    baseHeaders.set('content-length', String(head.size));
    return new Response(null, { status: 200, headers: baseHeaders });
  }

  const rangeHeader = req.headers.get('range');
  const range = parseRange(rangeHeader, head.size);
  if (range?.length === 0) {
    throw new HttpError(416, 'RANGE_NOT_SATISFIABLE', undefined, {
      'content-range': `bytes */${head.size}`,
    });
  }
  if (downloadUrl && !previewRequested && (rangeHeader === null || range)) {
    const url = await downloadUrl(head, disposition);
    if (url) return new Response(null, { status: 302, headers: { location: url, 'cache-control': 'private, no-store' } });
  }
  if (range) {
    const object = await backend.get(key, { offset: range.offset, length: range.length });
    const versioned = ensureFileVersion(object, head.revision);
    baseHeaders.set('content-length', String(range.length));
    baseHeaders.set('content-range', `bytes ${range.offset}-${range.offset + range.length - 1}/${head.size}`);
    return new Response(versioned.body, { status: 206, headers: baseHeaders });
  }

  const object = await backend.get(key);
  const versioned = ensureFileVersion(object, head.revision);
  baseHeaders.set('content-length', String(head.size));
  return new Response(versioned.body, { status: 200, headers: baseHeaders });
}

/**
 * Hard cap on LIST pages per `dirStats` call (1000 objects per page). The
 * anonymous public `/api/v1/public/statistics` path lowers this, because its cache keys are
 * split by `path`, so every new directory would otherwise be a fresh full scan.
 */
export const DIR_STATS_MAX_PAGES = 20;
export const ANONYMOUS_DIR_STATS_MAX_PAGES = 5;

export async function dirStats(
  env: StorageRef,
  rel: string,
  maxPages = DIR_STATS_MAX_PAGES,
): Promise<{ bytes: number; files: number; folders: number; complete: boolean }> {
  const prefix = keyFor(env.prefix, rel, true);
  let cursor: string | undefined;
  let bytes = 0;
  let files = 0;
  const folders = new Set<string>();
  let pages = 0;
  let complete = true;

  do {
    const page = await env.backend.list({ prefix, cursor, limit: 1000 });
    for (const object of page.objects) {
      if (object.key === prefix || object.key.endsWith('/')) continue;
      bytes += object.size;
      files += 1;
      const rest = object.key.slice(prefix.length);
      const slash = rest.lastIndexOf('/');
      if (slash > 0) folders.add(rest.slice(0, slash));
    }
    cursor = page.cursor ?? undefined;
    pages += 1;
    if (pages >= maxPages && page.cursor) {
      complete = false;
      break;
    }
  } while (cursor);

  return { bytes, files, folders: folders.size, complete };
}

export function readText(env: StorageRef, rel: string, maxBytes: number): Promise<string | null> {
  return readObjectText(env.backend, keyFor(env.prefix, rel), maxBytes);
}

export async function readObjectText(backend: StorageBackend, key: string, maxBytes: number, revision?: string): Promise<string | null> {
  const head = await backend.head(key);
  if (!head || (revision !== undefined && head.revision !== revision)) return null;
  if (head.size > maxBytes) throw new HttpError(413, 'FILE_TOO_LARGE');
  const object = await backend.get(key);
  if (!object) return null;
  const versioned = ensureFileVersion(object, head.revision);
  return new Response(versioned.body).text();
}

export async function makeFolder(env: StorageRef, rel: string): Promise<string> {
  const key = keyFor(env.prefix, rel, true);
  const [existingFolder, existingFile] = await Promise.all([env.backend.head(key), env.backend.head(keyFor(env.prefix, rel))]);
  if (existingFolder || existingFile || (await hasFileAncestor(env, rel))) {
    throw new HttpError(409, 'ALREADY_EXISTS', '同名文件或文件夹已存在。');
  }
  await env.backend.put(key, new Uint8Array(0), {
    contentType: 'application/x-directory',
  });
  return key;
}

export async function deleteEntry(env: StorageRef, rel: string, folder: boolean): Promise<void> {
  if (folder) {
    const prefix = keyFor(env.prefix, rel, true);
    const probe = await env.backend.list({ prefix, limit: 2 });
    const children = probe.objects.filter((object) => object.key !== prefix);
    if (children.length > 0) throw new HttpError(409, 'FOLDER_NOT_EMPTY');
    await env.backend.delete(prefix);
    return;
  }
  const key = keyFor(env.prefix, normalizeRel(rel), false);
  const head = await env.backend.head(key);
  if (!head) throw new HttpError(404, 'FILE_NOT_FOUND');
  await env.backend.delete(key);
}

export async function startMultipart(
  backend: StorageBackend,
  key: string,
  rel: string,
  contentType: string,
  options?: Omit<PutOptions, 'contentType'>,
): Promise<string> {
  return backend.createMultipart(key, {
    contentType: contentType || guessContentType(rel),
    ...options,
  });
}

export async function uploadPart(
  backend: StorageBackend,
  key: string,
  uploadId: string,
  partNumber: number,
  data: ReadableStream | ArrayBuffer,
  contentLength?: number,
): Promise<{ partNumber: number; etag: string }> {
  return backend.uploadPart(key, uploadId, partNumber, data, contentLength);
}

export async function abortMultipart(backend: StorageBackend, key: string, uploadId: string): Promise<void> {
  await backend.abortMultipart(key, uploadId);
}
