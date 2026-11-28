import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const require = createRequire(import.meta.url);
const wranglerRequire = createRequire(require.resolve('wrangler/package.json'));
const { build } = wranglerRequire('esbuild');
const { Miniflare, convertV4MiniflareOptions } = wranglerRequire('miniflare');

/**
 * Executable contract for StorageBackend. Every adapter must pass this suite;
 * provider-specific tests live next to the adapter (e.g. scripts/s3-selftest.mjs).
 */
test('R2Backend satisfies the storage contract', async (t) => {
  const bundle = await build({
    stdin: {
      contents: `
        export { R2Backend } from './worker/backends/r2.ts';
        export { metadataValue } from './worker/backends/types.ts';
      `,
      resolveDir: fileURLToPath(new URL('../', import.meta.url)),
    },
    bundle: true,
    format: 'esm',
    platform: 'neutral',
    write: false,
  });
  const directory = await mkdtemp(join(tmpdir(), 'midori-backend-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const modulePath = join(directory, 'backends.mjs');
  await writeFile(modulePath, bundle.outputFiles[0].text);
  const { R2Backend, metadataValue } = await import(pathToFileURL(modulePath).href);

  const mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: 'backend-selftest',
          compatibilityDate: '2026-11-01',
          modules: true,
          script: 'export default { fetch() { return new Response("ok"); } };',
          r2Buckets: ['TEST'],
        },
      ],
    }),
  );
  t.after(() => mf.dispose());

  const backend = new R2Backend(await mf.getR2Bucket('TEST'));
  const encoder = new TextEncoder();

  assert.deepEqual([...backend.capabilities].sort(), ['batchDelete', 'listWithMetadata', 'multipart']);

  const put = await backend.put('a/one.txt', encoder.encode('hello world'), {
    contentType: 'text/plain',
    customMetadata: { midoriUploadId: 'write-1' },
  });
  assert.equal(put.size, 11);
  assert.equal(put.contentType, 'text/plain');
  assert.ok(put.revision);
  assert.equal(metadataValue(put, 'MIDORIUPLOADID'), 'write-1');
  assert.ok(put.etag.includes('"'));

  const head = await backend.head('a/one.txt');
  assert.equal(head?.revision, put.revision);
  assert.equal(await backend.head('missing.txt'), null);

  const ranged = await backend.get('a/one.txt', { offset: 6, length: 5 });
  assert.equal(await new Response(ranged.body).text(), 'world');
  assert.equal(ranged.meta.revision, head.revision);

  await backend.put('a/dir/nested.txt', encoder.encode('nested'));
  const page = await backend.list({ prefix: 'a/', delimiter: '/', limit: 10 });
  assert.deepEqual(page.prefixes, ['a/dir/']);
  assert.deepEqual(
    page.objects.map((object) => object.key),
    ['a/one.txt'],
  );
  assert.equal(page.cursor, null);

  for (let index = 0; index < 3; index += 1) {
    await backend.put(`p/${index}.txt`, encoder.encode(String(index)));
  }
  const firstPage = await backend.list({ prefix: 'p/', limit: 2 });
  assert.equal(firstPage.objects.length, 2);
  assert.ok(firstPage.cursor);
  const secondPage = await backend.list({ prefix: 'p/', limit: 2, cursor: firstPage.cursor });
  assert.equal(secondPage.objects.length, 1);
  assert.equal(secondPage.cursor, null);

  const marker = await backend.put('made/', new Uint8Array(0), {
    contentType: 'application/x-directory',
  });
  assert.equal(marker.size, 0);

  const partOne = new Uint8Array(5 * 1024 * 1024).fill(65);
  const partTwo = encoder.encode('tail');
  const uploadId = await backend.createMultipart('big.bin', {
    contentType: 'application/octet-stream',
    customMetadata: { midoriUploadId: 'write-2' },
  });
  const uploaded = [
    await backend.uploadPart('big.bin', uploadId, 1, partOne.buffer),
    await backend.uploadPart('big.bin', uploadId, 2, partTwo),
  ];
  const completed = await backend.completeMultipart('big.bin', uploadId, uploaded);
  assert.equal(completed.size, partOne.length + partTwo.length);
  assert.equal(metadataValue(completed, 'midoriUploadId'), 'write-2');

  const readBack = await backend.get('big.bin');
  assert.equal(readBack.meta.size, completed.size);

  await backend.delete(['a/one.txt', 'a/dir/nested.txt']);
  assert.equal(await backend.head('a/one.txt'), null);
  assert.equal(await backend.head('a/dir/nested.txt'), null);
});
