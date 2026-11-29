import { describe, expect, it } from 'vitest';
import type { ListOptions, ListPage, ObjectBody, ObjectMeta, StorageBackend } from '../../../worker/backends/types';
import { HttpError } from '../../../worker/http';
import { dirStats, guessContentType, parseRange, type StorageRef, serveObject, toFileEntry } from '../../../worker/r2';

type StoredObject = {
  bytes: Uint8Array;
  contentType?: string | null;
  revision?: string;
  uploaded?: Date;
};

function storedMeta(key: string, object: StoredObject): ObjectMeta {
  return {
    key,
    size: object.bytes.byteLength,
    revision: object.revision ?? `rev:${key}`,
    etag: `"etag:${key}"`,
    contentType: object.contentType ?? null,
    uploaded: object.uploaded ?? new Date('2024-05-06T07:08:09Z'),
    customMetadata: {},
  };
}

function backendWith(objects: Record<string, StoredObject>): StorageBackend {
  const backend: StorageBackend = {
    capabilities: new Set(),
    async head(key) {
      return key in objects ? storedMeta(key, objects[key]!) : null;
    },
    async get(key, range) {
      const object = objects[key];
      if (!object) return null;
      const bytes = range ? object.bytes.slice(range.offset, range.offset + range.length) : object.bytes;
      return { meta: storedMeta(key, object), body: new Response(bytes).body! } satisfies ObjectBody;
    },
    async put(key, _body, options) {
      const bytes = new Uint8Array(0);
      objects[key] = { bytes, contentType: options?.contentType ?? null };
      return storedMeta(key, objects[key]!);
    },
    async delete() {},
    async list(options: ListOptions): Promise<ListPage> {
      const keys = Object.keys(objects).filter((key) => key.startsWith(options.prefix));
      return {
        objects: keys.map((key) => storedMeta(key, objects[key]!)),
        prefixes: [],
        cursor: null,
      };
    },
    async createMultipart() {
      return 'upload-1';
    },
    async uploadPart(_key, _uploadId, partNumber) {
      return { partNumber, etag: `"part-${partNumber}"` };
    },
    async completeMultipart(key) {
      return storedMeta(key, objects[key]!);
    },
    async abortMultipart() {},
  };
  return backend;
}

function storage(objects: Record<string, StoredObject>, prefix = 'root/'): StorageRef {
  return { backend: backendWith(objects), prefix };
}

async function failure(promise: Promise<unknown>): Promise<HttpError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HttpError) return error;
    throw error;
  }
  throw new Error('expected the promise to reject');
}

const encoder = new TextEncoder();

describe('guessContentType', () => {
  it('maps known extensions case-insensitively and falls back to octet-stream', () => {
    expect(guessContentType('photo.PNG')).toBe('image/png');
    expect(guessContentType('movie.mkv')).toBe('video/x-matroska');
    expect(guessContentType('notes.md')).toBe('text/markdown; charset=utf-8');
    expect(guessContentType('data.json')).toBe('application/json');
    expect(guessContentType('bundle.apk')).toBe('application/vnd.android.package-archive');
    expect(guessContentType('blob.xyz')).toBe('application/octet-stream');
    expect(guessContentType('README')).toBe('application/octet-stream');
    expect(guessContentType('folder/name.')).toBe('application/octet-stream');
  });
});

describe('toFileEntry', () => {
  it('derives the name and modified timestamp from the relative path and object', () => {
    const object = storedMeta('root/a/b.txt', { bytes: encoder.encode('hi') });
    const entry = toFileEntry('a/b.txt', object);
    expect(entry).toMatchObject({ type: 'file', name: 'b.txt', size: 2 });
    expect(entry.modified).toBe('2024-05-06T07:08:09.000Z');
  });

  it('replaces a missing or generic metadata type with a guess and preserves explicit types', () => {
    const bytes = encoder.encode('x');
    expect(toFileEntry('a.png', storedMeta('root/a.png', { bytes, contentType: null })).contentType).toBe('image/png');
    expect(toFileEntry('a.png', storedMeta('root/a.png', { bytes, contentType: 'application/octet-stream' })).contentType).toBe(
      'image/png',
    );
    expect(toFileEntry('a.bin', storedMeta('root/a.bin', { bytes, contentType: 'text/plain; charset=utf-8' })).contentType).toBe(
      'text/plain; charset=utf-8',
    );
  });
});

describe('parseRange', () => {
  it('returns null when there is no usable range header', () => {
    expect(parseRange(null, 100)).toBeNull();
    expect(parseRange('', 100)).toBeNull();
    expect(parseRange('items=0-1', 100)).toBeNull();
    expect(parseRange('bytes=-', 100)).toBeNull();
    expect(parseRange('bytes=0-1,2-3', 100)).toBeNull();
    expect(parseRange('bytes=abc-def', 100)).toBeNull();
  });

  it('parses closed, open and suffix ranges', () => {
    expect(parseRange('bytes=0-9', 100)).toEqual({ offset: 0, length: 10 });
    expect(parseRange('bytes=10-', 100)).toEqual({ offset: 10, length: 90 });
    expect(parseRange('bytes=-10', 100)).toEqual({ offset: 90, length: 10 });
    expect(parseRange('  bytes=5-5  ', 100)).toEqual({ offset: 5, length: 1 });
  });

  it('clamps the end to the object size', () => {
    expect(parseRange('bytes=90-999', 100)).toEqual({ offset: 90, length: 10 });
    expect(parseRange('bytes=-999', 100)).toEqual({ offset: 0, length: 100 });
  });

  it('reports an empty slice for unsatisfiable ranges', () => {
    expect(parseRange('bytes=100-', 100)).toEqual({ offset: 100, length: 0 });
    expect(parseRange('bytes=5-3', 100)).toEqual({ offset: 100, length: 0 });
    expect(parseRange('bytes=-0', 100)).toEqual({ offset: 100, length: 0 });
    expect(parseRange('bytes=0-', 0)).toEqual({ offset: 0, length: 0 });
  });
});

describe('serveObject', () => {
  const bytes = encoder.encode('0123456789');

  it('serves a full public object with metadata headers', async () => {
    const ref = storage({ 'root/a.txt': { bytes, contentType: 'text/plain' } });
    const response = await serveObject(new Request('https://example.com/file/a.txt'), ref.backend, 'root/a.txt', 'a.txt', 'public');
    expect(response.status).toBe(200);
    expect(await response.text()).toBe('0123456789');
    expect(response.headers.get('content-length')).toBe('10');
    expect(response.headers.get('accept-ranges')).toBe('bytes');
    expect(response.headers.get('cache-control')).toBe('public, max-age=300');
    expect(response.headers.get('content-disposition')).toContain('attachment');
    expect(response.headers.get('x-frame-options')).toBe('SAMEORIGIN');
  });

  it('marks private responses as non-cacheable and unindexable', async () => {
    const ref = storage({ 'root/a.txt': { bytes, contentType: 'text/plain' } });
    const response = await serveObject(new Request('https://example.com/file/a.txt'), ref.backend, 'root/a.txt', 'a.txt', 'private');
    expect(response.headers.get('cache-control')).toBe('private, no-store');
    expect(response.headers.get('x-robots-tag')).toBe('noindex, nofollow');
    expect(response.headers.get('cross-origin-resource-policy')).toBe('same-origin');
  });

  it('returns 304 on a matching etag and answers HEAD without a body', async () => {
    const ref = storage({ 'root/a.txt': { bytes, contentType: 'text/plain' } });
    const notModified = await serveObject(
      new Request('https://example.com/file/a.txt', { headers: { 'if-none-match': '"etag:root/a.txt"' } }),
      ref.backend,
      'root/a.txt',
      'a.txt',
      'public',
    );
    expect(notModified.status).toBe(304);
    expect(await notModified.text()).toBe('');

    const head = await serveObject(
      new Request('https://example.com/file/a.txt', { method: 'HEAD' }),
      ref.backend,
      'root/a.txt',
      'a.txt',
      'public',
    );
    expect(head.status).toBe(200);
    expect(head.headers.get('content-length')).toBe('10');
    expect((await head.arrayBuffer()).byteLength).toBe(0);
  });

  it('returns 206 with the requested slice', async () => {
    const ref = storage({ 'root/a.txt': { bytes, contentType: 'text/plain' } });
    const response = await serveObject(
      new Request('https://example.com/file/a.txt', { headers: { range: 'bytes=2-4' } }),
      ref.backend,
      'root/a.txt',
      'a.txt',
      'public',
    );
    expect(response.status).toBe(206);
    expect(await response.text()).toBe('234');
    expect(response.headers.get('content-length')).toBe('3');
    expect(response.headers.get('content-range')).toBe('bytes 2-4/10');
  });

  it('returns 416 for an unsatisfiable range and 404 for missing or stale objects', async () => {
    const ref = storage({ 'root/a.txt': { bytes, contentType: 'text/plain' } });
    const rangeError = await failure(
      serveObject(
        new Request('https://example.com/file/a.txt', { headers: { range: 'bytes=99-' } }),
        ref.backend,
        'root/a.txt',
        'a.txt',
        'public',
      ),
    );
    expect(rangeError.status).toBe(416);
    expect(rangeError.extraHeaders['content-range']).toBe('bytes */10');

    expect(
      (
        await failure(
          serveObject(
            new Request('https://example.com/file/missing.txt'),
            storage({}).backend,
            'root/missing.txt',
            'missing.txt',
            'public',
          ),
        )
      ).code,
    ).toBe('FILE_NOT_FOUND');
    expect(
      (await failure(serveObject(new Request('https://example.com/file/a.txt'), ref.backend, 'root/a.txt', 'a.txt', 'public', 'old'))).code,
    ).toBe('FILE_NOT_FOUND');
  });

  it('only inlines safe content types when requested', async () => {
    const ref = storage({
      'root/a.txt': { bytes, contentType: 'text/plain' },
      'root/a.html': { bytes, contentType: 'text/html' },
    });
    const inlineText = await serveObject(
      new Request('https://example.com/file/a.txt?inline=1'),
      ref.backend,
      'root/a.txt',
      'a.txt',
      'public',
    );
    expect(inlineText.headers.get('content-disposition')).toContain('inline');

    const html = await serveObject(new Request('https://example.com/file/a.html?inline=1'), ref.backend, 'root/a.html', 'a.html', 'public');
    expect(html.headers.get('content-disposition')).toContain('attachment');

    const noQuery = await serveObject(new Request('https://example.com/file/a.txt'), ref.backend, 'root/a.txt', 'a.txt', 'public');
    expect(noQuery.headers.get('content-disposition')).toContain('attachment');
  });

  it('sandboxes SVG inline responses and sanitizes the ascii fallback filename', async () => {
    const ref = storage({
      'root/a.svg': { bytes, contentType: 'image/svg+xml' },
      'root/a"b.txt': { bytes, contentType: 'text/plain' },
    });
    const svg = await serveObject(new Request('https://example.com/file/a.svg?inline=1'), ref.backend, 'root/a.svg', 'a.svg', 'public');
    expect(svg.headers.get('content-security-policy')).toContain('sandbox');

    const quoted = await serveObject(new Request('https://example.com/file/a"b.txt'), ref.backend, 'root/a"b.txt', 'a"b.txt', 'public');
    const disposition = quoted.headers.get('content-disposition')!;
    expect(disposition).toContain('filename="a_b.txt"');
    expect(disposition).toContain("filename*=UTF-8''a%22b.txt");
  });
});

describe('dirStats', () => {
  it('counts bytes, files and distinct folders and handles empty folders', async () => {
    const ref = storage({
      'root/a.txt': { bytes: encoder.encode('0123456789') },
      'root/dir/b.txt': { bytes: encoder.encode('01234') },
      'root/dir/sub/c.txt': { bytes: encoder.encode('0123456') },
      'root/empty/': { bytes: new Uint8Array(0) },
      'root/': { bytes: new Uint8Array(0) },
    });
    await expect(dirStats(ref, '')).resolves.toEqual({ bytes: 22, files: 3, folders: 2, complete: true });
    await expect(dirStats(storage({}), 'nothing')).resolves.toEqual({
      bytes: 0,
      files: 0,
      folders: 0,
      complete: true,
    });
  });

  it('stops at an explicit page budget and reports incomplete results', async () => {
    let page = 0;
    const backend = backendWith({});
    backend.list = async () => {
      const index = page++;
      return {
        objects: [storedMeta(`root/f${index}.txt`, { bytes: encoder.encode('x') })],
        prefixes: [],
        cursor: index < 4 ? `c${index + 1}` : null,
      };
    };
    await expect(dirStats({ backend, prefix: 'root/' }, '', 2)).resolves.toEqual({
      bytes: 2,
      files: 2,
      folders: 0,
      complete: false,
    });
  });
});
