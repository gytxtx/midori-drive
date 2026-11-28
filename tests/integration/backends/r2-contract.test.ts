import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { importBundle } from '../../helpers/bundle';
import { createMiniflare, type MiniflareInstance } from '../../helpers/miniflare';

/**
 * Executable contract for StorageBackend. Every adapter must pass this suite;
 * provider-specific tests live next to the adapter (e.g. `s3/adapter.test.ts`).
 */

interface R2BackendModule {
  R2Backend: new (bucket: R2Bucket) => StorageBackendLike;
  metadataValue: (meta: StorageBackendMeta | null | undefined, key: string) => string | undefined;
}

interface StorageBackendMeta {
  key: string;
  size: number;
  revision: string;
  etag: string;
  contentType: string | null;
  uploaded: Date;
  customMetadata: Record<string, string>;
}

interface StorageBackendLike {
  readonly capabilities: ReadonlySet<string>;
  head(key: string): Promise<StorageBackendMeta | null>;
  get(key: string, range?: { offset: number; length: number }): Promise<{ meta: StorageBackendMeta; body: ReadableStream } | null>;
  put(
    key: string,
    body: Uint8Array,
    options?: { contentType?: string; customMetadata?: Record<string, string> },
  ): Promise<StorageBackendMeta>;
  delete(keys: string | string[]): Promise<void>;
  list(options: { prefix: string; delimiter?: string; cursor?: string; limit: number }): Promise<{
    objects: StorageBackendMeta[];
    prefixes: string[];
    cursor: string | null;
  }>;
  createMultipart(key: string, options?: { contentType?: string; customMetadata?: Record<string, string> }): Promise<string>;
  uploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    body: ArrayBuffer | Uint8Array,
    contentLength?: number,
  ): Promise<{ partNumber: number; etag: string }>;
  completeMultipart(key: string, uploadId: string, parts: Array<{ partNumber: number; etag: string }>): Promise<StorageBackendMeta>;
}

const encoder = new TextEncoder();
let mf: MiniflareInstance;
let backend: StorageBackendLike;
let metadataValue: R2BackendModule['metadataValue'];

beforeAll(async () => {
  const { R2Backend, metadataValue: readMetadata } = await importBundle<R2BackendModule>(
    `
      export { R2Backend } from './worker/backends/r2.ts';
      export { metadataValue } from './worker/backends/types.ts';
    `,
  );
  metadataValue = readMetadata;
  mf = createMiniflare({
    name: 'r2-contract',
    script: 'export default { fetch() { return new Response("ok"); } };',
    r2Buckets: ['TEST'],
  });
  backend = new R2Backend(await mf.getR2Bucket('TEST'));
});

afterAll(async () => {
  await mf?.dispose();
});

describe('R2Backend storage contract', () => {
  it('advertises the R2 capability set', () => {
    expect([...backend.capabilities].sort()).toEqual(['batchDelete', 'listWithMetadata', 'multipart']);
  });

  it('round-trips objects with content type, metadata and a revision', async () => {
    const put = await backend.put('basic/one.txt', encoder.encode('hello world'), {
      contentType: 'text/plain',
      customMetadata: { midoriUploadId: 'write-1' },
    });
    expect(put.size).toBe(11);
    expect(put.contentType).toBe('text/plain');
    expect(put.revision).toBeTruthy();
    expect(metadataValue(put, 'MIDORIUPLOADID')).toBe('write-1');
    expect(put.etag).toContain('"');

    const head = await backend.head('basic/one.txt');
    expect(head?.revision).toBe(put.revision);
    expect(await backend.head('basic/missing.txt')).toBeNull();

    const ranged = await backend.get('basic/one.txt', { offset: 6, length: 5 });
    expect(await new Response(ranged!.body).text()).toBe('world');
    expect(ranged!.meta.revision).toBe(head!.revision);
  });

  it('lists directories as prefixes and paginates with an opaque cursor', async () => {
    await backend.put('listing/a/one.txt', encoder.encode('one'));
    await backend.put('listing/a/dir/nested.txt', encoder.encode('nested'));
    const page = await backend.list({ prefix: 'listing/a/', delimiter: '/', limit: 10 });
    expect(page.prefixes).toEqual(['listing/a/dir/']);
    expect(page.objects.map((object) => object.key)).toEqual(['listing/a/one.txt']);
    expect(page.cursor).toBeNull();

    for (let index = 0; index < 3; index += 1) {
      await backend.put(`paging/${index}.txt`, encoder.encode(String(index)));
    }
    const firstPage = await backend.list({ prefix: 'paging/', limit: 2 });
    expect(firstPage.objects).toHaveLength(2);
    expect(firstPage.cursor).toBeTruthy();
    const secondPage = await backend.list({ prefix: 'paging/', limit: 2, cursor: firstPage.cursor! });
    expect(secondPage.objects).toHaveLength(1);
    expect(secondPage.cursor).toBeNull();
  });

  it('stores a zero-length directory marker', async () => {
    const marker = await backend.put('markers/made/', new Uint8Array(0), { contentType: 'application/x-directory' });
    expect(marker.size).toBe(0);
  });

  it('completes multipart uploads with metadata and size intact', async () => {
    const partOne = new Uint8Array(5 * 1024 * 1024).fill(65);
    const partTwo = encoder.encode('tail');
    const uploadId = await backend.createMultipart('multipart/big.bin', {
      contentType: 'application/octet-stream',
      customMetadata: { midoriUploadId: 'write-2' },
    });
    const uploaded = [
      await backend.uploadPart('multipart/big.bin', uploadId, 1, partOne.buffer),
      await backend.uploadPart('multipart/big.bin', uploadId, 2, partTwo),
    ];
    const completed = await backend.completeMultipart('multipart/big.bin', uploadId, uploaded);
    expect(completed.size).toBe(partOne.length + partTwo.length);
    expect(metadataValue(completed, 'midoriUploadId')).toBe('write-2');

    const readBack = await backend.get('multipart/big.bin');
    expect(readBack!.meta.size).toBe(completed.size);
  });

  it('batch deletes every requested key', async () => {
    await backend.put('delete/one.txt', encoder.encode('one'));
    await backend.put('delete/dir/nested.txt', encoder.encode('nested'));
    await backend.delete(['delete/one.txt', 'delete/dir/nested.txt']);
    expect(await backend.head('delete/one.txt')).toBeNull();
    expect(await backend.head('delete/dir/nested.txt')).toBeNull();
  });
});
