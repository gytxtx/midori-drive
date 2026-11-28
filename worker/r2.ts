import { HttpError } from './http';
import { baseName, keyFor, normalizeRel } from './paths';
import type { Env } from './types';

export interface FolderEntry {
  type: 'folder';
  name: string;
}

export interface FileEntry {
  type: 'file';
  name: string;
  size: number;
  modified: string;
  contentType: string;
}

export type Entry = FolderEntry | FileEntry;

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

function toFileEntry(rel: string, object: R2Object): FileEntry {
  const metadataType = object.httpMetadata?.contentType;
  return {
    type: 'file',
    name: baseName(rel),
    size: object.size,
    modified: object.uploaded.toISOString(),
    contentType:
      !metadataType || metadataType === 'application/octet-stream' ? guessContentType(rel) : metadataType,
  };
}

export async function listDir(
  env: Env,
  rel: string,
  cursor: string | null,
): Promise<{ entries: Entry[]; cursor: string | null }> {
  const prefix = keyFor(env.BUCKET_PREFIX, rel, true);
  const result = await env.BUCKET.list({
    prefix,
    delimiter: '/',
    limit: 500,
    cursor: cursor ?? undefined,
    include: ['httpMetadata'],
  });

  const folders: FolderEntry[] = result.delimitedPrefixes
    .map((item) => item.slice(prefix.length).replace(/\/$/, ''))
    .filter(Boolean)
    .map((name) => ({ type: 'folder', name }));

  const files: FileEntry[] = result.objects
    .filter((object) => object.key !== prefix && !object.key.endsWith('/'))
    .map((object) => toFileEntry(object.key.slice(prefix.length), object));

  return {
    entries: [...folders, ...files],
    cursor: result.truncated ? (result.cursor ?? null) : null,
  };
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

function contentDisposition(name: string, inline: boolean): string {
  const ascii = name.replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `${inline ? 'inline' : 'attachment'}; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

export async function serveFile(req: Request, env: Env, rel: string): Promise<Response> {
  const key = keyFor(env.BUCKET_PREFIX, rel, false);
  const head = await env.BUCKET.head(key);
  if (!head) throw new HttpError(404, 'FILE_NOT_FOUND');

  const name = baseName(rel);
  const metadataType = head.httpMetadata?.contentType;
  const contentType =
    !metadataType || metadataType === 'application/octet-stream' ? guessContentType(rel) : metadataType;
  const inline = new URL(req.url).searchParams.get('inline') === '1';

  const baseHeaders = new Headers({
    'content-type': contentType,
    'accept-ranges': 'bytes',
    etag: head.httpEtag,
    'last-modified': head.uploaded.toUTCString(),
    'content-disposition': contentDisposition(name, inline),
    'cache-control': 'public, max-age=300',
    'x-content-type-options': 'nosniff',
    'x-frame-options': 'SAMEORIGIN',
    'content-security-policy': "frame-ancestors 'self'",
  });

  if (req.headers.get('if-none-match') === head.httpEtag) {
    return new Response(null, { status: 304, headers: baseHeaders });
  }

  if (req.method === 'HEAD') {
    baseHeaders.set('content-length', String(head.size));
    return new Response(null, { status: 200, headers: baseHeaders });
  }

  const range = parseRange(req.headers.get('range'), head.size);
  if (range) {
    if (range.length === 0) {
      throw new HttpError(416, 'RANGE_NOT_SATISFIABLE', undefined, {
        'content-range': `bytes */${head.size}`,
      });
    }
    const object = await env.BUCKET.get(key, { range: { offset: range.offset, length: range.length } });
    if (!object || !('body' in object) || !object.body) throw new HttpError(404, 'FILE_NOT_FOUND');
    baseHeaders.set('content-length', String(range.length));
    baseHeaders.set(
      'content-range',
      `bytes ${range.offset}-${range.offset + range.length - 1}/${head.size}`,
    );
    return new Response(object.body, { status: 206, headers: baseHeaders });
  }

  const object = await env.BUCKET.get(key);
  if (!object || !('body' in object) || !object.body) throw new HttpError(404, 'FILE_NOT_FOUND');
  baseHeaders.set('content-length', String(head.size));
  return new Response(object.body, { status: 200, headers: baseHeaders });
}

export async function dirStats(
  env: Env,
  rel: string,
): Promise<{ bytes: number; files: number; folders: number; complete: boolean }> {
  const prefix = keyFor(env.BUCKET_PREFIX, rel, true);
  let cursor: string | undefined;
  let bytes = 0;
  let files = 0;
  const folders = new Set<string>();
  let pages = 0;
  let complete = true;

  do {
    const page = await env.BUCKET.list({ prefix, cursor, limit: 1000 });
    for (const object of page.objects) {
      if (object.key === prefix || object.key.endsWith('/')) continue;
      bytes += object.size;
      files += 1;
      const rest = object.key.slice(prefix.length);
      const slash = rest.lastIndexOf('/');
      if (slash > 0) folders.add(rest.slice(0, slash));
    }
    cursor = page.truncated ? page.cursor : undefined;
    pages += 1;
    if (pages >= 20 && page.truncated) {
      complete = false;
      break;
    }
  } while (cursor);

  return { bytes, files, folders: folders.size, complete };
}

export async function readText(env: Env, rel: string, maxBytes: number): Promise<string | null> {
  const key = keyFor(env.BUCKET_PREFIX, rel, false);
  const head = await env.BUCKET.head(key);
  if (!head) return null;
  if (head.size > maxBytes) throw new HttpError(413, 'FILE_TOO_LARGE');
  const object = await env.BUCKET.get(key);
  if (!object || !('body' in object) || !object.body) return null;
  return object.text();
}

export async function makeFolder(env: Env, rel: string): Promise<string> {
  const key = keyFor(env.BUCKET_PREFIX, rel, true);
  const existing = await env.BUCKET.head(key);
  if (existing) throw new HttpError(409, 'ALREADY_EXISTS');
  await env.BUCKET.put(key, new Uint8Array(0), {
    httpMetadata: { contentType: 'application/x-directory' },
  });
  return key;
}

export async function deleteEntry(env: Env, rel: string, folder: boolean): Promise<void> {
  if (folder) {
    const prefix = keyFor(env.BUCKET_PREFIX, rel, true);
    const probe = await env.BUCKET.list({ prefix, limit: 2 });
    const children = probe.objects.filter((object) => object.key !== prefix);
    if (children.length > 0) throw new HttpError(409, 'FOLDER_NOT_EMPTY');
    await env.BUCKET.delete(prefix);
    return;
  }
  const key = keyFor(env.BUCKET_PREFIX, normalizeRel(rel), false);
  const head = await env.BUCKET.head(key);
  if (!head) throw new HttpError(404, 'FILE_NOT_FOUND');
  await env.BUCKET.delete(key);
}

export async function objectExists(env: Env, rel: string): Promise<boolean> {
  const head = await env.BUCKET.head(keyFor(env.BUCKET_PREFIX, rel, false));
  return head !== null;
}

export async function startMultipart(
  env: Env,
  rel: string,
  contentType: string,
): Promise<{ key: string; uploadId: string }> {
  const key = keyFor(env.BUCKET_PREFIX, rel, false);
  const upload = await env.BUCKET.createMultipartUpload(key, {
    httpMetadata: { contentType: contentType || guessContentType(rel) },
  });
  return { key, uploadId: upload.uploadId };
}

export async function uploadPart(
  env: Env,
  key: string,
  uploadId: string,
  partNumber: number,
  data: ArrayBuffer,
): Promise<{ partNumber: number; etag: string }> {
  const upload = env.BUCKET.resumeMultipartUpload(key, uploadId);
  const part = await upload.uploadPart(partNumber, data);
  return { partNumber: part.partNumber, etag: part.etag };
}

export async function completeMultipart(
  env: Env,
  key: string,
  uploadId: string,
  parts: Array<{ partNumber: number; etag: string }>,
): Promise<void> {
  const upload = env.BUCKET.resumeMultipartUpload(key, uploadId);
  await upload.complete(parts);
}

export async function abortMultipart(env: Env, key: string, uploadId: string): Promise<void> {
  const upload = env.BUCKET.resumeMultipartUpload(key, uploadId);
  await upload.abort();
}
