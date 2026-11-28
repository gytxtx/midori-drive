import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const wranglerRequire = createRequire(require.resolve('wrangler/package.json'));
const { build } = wranglerRequire('esbuild');

const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../worker/backends/s3/index.ts', import.meta.url))],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  write: false,
});
const source = bundle.outputFiles[0].text;
const { createS3Backend } = await import('data:text/javascript;base64,' + Buffer.from(source).toString('base64'));

const credentials = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'very-secret-key' };
const state = { requests: [], handler: null };
const originalFetch = globalThis.fetch;

function reset(handler) {
  state.requests = [];
  state.handler = handler;
}

async function readBody(body) {
  if (body === undefined || body === null) return '';
  if (typeof body === 'string') return body;
  if (body instanceof Uint8Array) return Buffer.from(body).toString('utf8');
  if (body instanceof ArrayBuffer) return Buffer.from(body).toString('utf8');
  if (typeof body.getReader === 'function') {
    const reader = body.getReader();
    const chunks = [];
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(Buffer.from(value));
    }
    reader.releaseLock();
    return Buffer.concat(chunks).toString('utf8');
  }
  return '';
}

globalThis.fetch = async (input, init = {}) => {
  const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
  const request = {
    method: (init.method ?? 'GET').toUpperCase(),
    url,
    headers: new Headers(init.headers),
    body: await readBody(init.body),
  };
  state.requests.push(request);
  assert.equal(typeof state.handler, 'function', `unexpected S3 request: ${request.method} ${url}`);
  return state.handler(request);
};

function xml(body, status = 200) {
  return new Response(body, { status, headers: { 'content-type': 'application/xml' } });
}

function backend(overrides = {}, creds = credentials) {
  return createS3Backend(
    {
      endpoint: 'https://s3.us-east-1.amazonaws.com',
      region: 'us-east-1',
      bucket: 'my-bucket',
      addressingMode: 'path',
      ...overrides,
    },
    creds,
  );
}

function signedHeaders(authorization) {
  const match = /SignedHeaders=([^,]+)/.exec(authorization);
  assert.ok(match, `Authorization header has no SignedHeaders: ${authorization}`);
  return match[1].split(';');
}

function requestsOf(method) {
  return state.requests.filter((request) => request.method === method);
}

test('S3 backend against a fake S3 endpoint', async (t) => {
  t.after(() => {
    globalThis.fetch = originalFetch;
  });

  await t.test('path-style HEAD signs host, content hash and date', async () => {
    reset(
      () =>
        new Response(null, {
          status: 200,
          headers: {
            'content-length': '4',
            'content-type': 'text/plain',
            etag: '"e1"',
            'last-modified': 'Wed, 01 Jan 2025 00:00:00 GMT',
          },
        }),
    );

    const meta = await backend().head('a/b c.txt');
    assert.ok(meta);
    assert.equal(state.requests.length, 1);
    const [request] = state.requests;
    assert.equal(request.method, 'HEAD');
    assert.equal(request.url, 'https://s3.us-east-1.amazonaws.com/my-bucket/a/b%20c.txt');

    const authorization = request.headers.get('authorization');
    assert.match(
      authorization,
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/us-east-1\/s3\/aws4_request,SignedHeaders=[^,]+,Signature=[0-9a-f]{64}$/,
    );
    const signed = signedHeaders(authorization);
    assert.ok(signed.includes('host'));
    assert.ok(signed.includes('x-amz-content-sha256'));
    assert.ok(signed.includes('x-amz-date'));
    assert.equal(request.headers.get('x-amz-content-sha256'), 'UNSIGNED-PAYLOAD');

    assert.deepEqual(meta, {
      key: 'a/b c.txt',
      size: 4,
      revision: '"e1"',
      etag: '"e1"',
      contentType: 'text/plain',
      uploaded: new Date('Wed, 01 Jan 2025 00:00:00 GMT'),
      customMetadata: {},
    });
  });

  await t.test('virtual-host addressing keeps the bucket out of the path', async () => {
    reset(() => new Response(null, { status: 200, headers: { 'content-length': '1', etag: '"v"' } }));

    const meta = await backend({ addressingMode: 'virtual-host' }).head('dir/file.txt');
    assert.ok(meta);
    assert.equal(state.requests[0].url, 'https://my-bucket.s3.us-east-1.amazonaws.com/dir/file.txt');
    assert.ok(!state.requests[0].url.includes('/my-bucket/'));
  });

  await t.test('PUT lower-cases metadata and HEAD supplies the returned revision', async () => {
    reset((request) =>
      request.method === 'PUT'
        ? new Response(null, { status: 200, headers: { etag: '"put-etag"' } })
        : new Response(null, {
            status: 200,
            headers: {
              'content-length': '5',
              'content-type': 'text/plain',
              etag: '"put-etag"',
              'x-amz-meta-midoriuploadid': 'write-9',
              'x-amz-meta-foo': 'Bar',
            },
          }),
    );

    const meta = await backend().put('dir/file.txt', new TextEncoder().encode('hello'), {
      contentType: 'text/plain',
      customMetadata: { Foo: 'Bar', midoriUploadId: 'write-9' },
    });

    const [put] = requestsOf('PUT');
    assert.ok(put);
    assert.equal(put.headers.get('content-type'), 'text/plain');
    assert.equal(put.headers.get('x-amz-meta-foo'), 'Bar');
    assert.equal(put.headers.get('x-amz-meta-midoriuploadid'), 'write-9');
    assert.equal(put.body, 'hello');

    const signed = signedHeaders(put.headers.get('authorization'));
    assert.ok(signed.includes('content-type'));
    assert.ok(signed.includes('x-amz-meta-foo'));
    assert.ok(signed.includes('x-amz-meta-midoriuploadid'));

    assert.equal(state.requests.at(-1).method, 'HEAD');
    assert.equal(meta.revision, 'write-9');
    assert.equal(meta.customMetadata.foo, 'Bar');
    assert.equal(meta.customMetadata.midoriuploadid, 'write-9');
    assert.equal(meta.contentType, 'text/plain');
    assert.equal(meta.size, 5);
  });

  await t.test('HEAD metadata keys are lower-cased and the write id wins over the ETag', async () => {
    reset(
      () =>
        new Response(null, {
          status: 200,
          headers: {
            'content-length': '7',
            ETag: '"fallback"',
            'X-Amz-Meta-MidoriUploadId': 'write-abc',
            'X-Amz-Meta-Mixed-Case': 'Value',
          },
        }),
    );

    const meta = await backend().head('object.bin');
    assert.ok(meta);
    assert.equal(meta.etag, '"fallback"');
    assert.equal(meta.revision, 'write-abc');
    assert.deepEqual(meta.customMetadata, { midoriuploadid: 'write-abc', 'mixed-case': 'Value' });
  });

  await t.test('signPayload buffers the body and signs its SHA-256', async () => {
    reset((request) =>
      request.method === 'PUT'
        ? new Response(null, { status: 200 })
        : new Response(null, { status: 200, headers: { 'content-length': '5' } }),
    );

    await backend({ signPayload: true }).put('signed.bin', new TextEncoder().encode('hello'));
    const [put] = requestsOf('PUT');
    assert.equal(put.headers.get('x-amz-content-sha256'), createHash('sha256').update('hello').digest('hex'));
    assert.equal(put.body, 'hello');
  });

  await t.test('GET sends a range header, returns the body, and maps 404 to null', async () => {
    reset((request) => {
      if (request.url.endsWith('/missing')) return new Response(null, { status: 404 });
      return new Response('hello', {
        status: 206,
        headers: {
          'content-length': '5',
          'content-type': 'text/plain',
          etag: '"range-etag"',
          'last-modified': 'Thu, 02 Jan 2025 00:00:00 GMT',
        },
      });
    });

    const object = await backend().get('dir/file.txt', { offset: 2, length: 3 });
    assert.ok(object);
    assert.equal(state.requests[0].headers.get('range'), 'bytes=2-4');
    assert.equal(await new Response(object.body).text(), 'hello');
    assert.equal(object.meta.revision, '"range-etag"');

    assert.equal(await backend().get('missing'), null);
    assert.equal(await backend().head('missing'), null);
  });

  await t.test('list parses URL-encoded keys, prefixes and the continuation token', async () => {
    reset(() =>
      xml(`<?xml version="1.0" encoding="UTF-8"?>
      <ListBucketResult xmlns="http://s3.amazonaws.com/doc/2006-03-01/">
        <Name>my-bucket</Name>
        <Prefix>folder%2F</Prefix>
        <KeyCount>2</KeyCount>
        <MaxKeys>25</MaxKeys>
        <IsTruncated>true</IsTruncated>
        <Contents>
          <Key>folder%2Ffile%20one.txt</Key>
          <LastModified>2025-01-02T03:04:05.000Z</LastModified>
          <ETag>&quot;etag-1&quot;</ETag>
          <Size>12</Size>
          <StorageClass>STANDARD</StorageClass>
        </Contents>
        <Contents>
          <Key>folder%2Ffile2.txt</Key>
          <LastModified>2025-01-03T03:04:05.000Z</LastModified>
          <ETag>&quot;etag-2&quot;</ETag>
          <Size>3</Size>
        </Contents>
        <CommonPrefixes><Prefix>folder%2Fsub%2F</Prefix></CommonPrefixes>
        <CommonPrefixes><Prefix>folder%2Fother%2F</Prefix></CommonPrefixes>
        <NextContinuationToken>next-token</NextContinuationToken>
        <EncodingType>url</EncodingType>
      </ListBucketResult>`),
    );

    const page = await backend().list({ prefix: 'folder/', delimiter: '/', limit: 25 });
    const [request] = state.requests;
    assert.equal(request.method, 'GET');
    assert.ok(request.url.includes('list-type=2'));
    assert.ok(request.url.includes('encoding-type=url'));
    assert.ok(request.url.includes('prefix=folder%2F'));
    assert.ok(request.url.includes('delimiter=%2F'));
    assert.ok(request.url.includes('max-keys=25'));

    assert.equal(page.objects.length, 2);
    assert.deepEqual(page.objects[0], {
      key: 'folder/file one.txt',
      size: 12,
      revision: '"etag-1"',
      etag: '"etag-1"',
      contentType: null,
      uploaded: new Date('2025-01-02T03:04:05.000Z'),
      customMetadata: {},
    });
    assert.deepEqual(page.prefixes, ['folder/sub/', 'folder/other/']);
    assert.equal(page.cursor, 'next-token');
  });

  await t.test('list without a continuation token ends cleanly', async () => {
    reset(() =>
      xml(`<ListBucketResult>
      <IsTruncated>false</IsTruncated>
      <KeyCount>0</KeyCount>
    </ListBucketResult>`),
    );

    const page = await backend().list({ prefix: '', limit: 10 });
    assert.deepEqual(page.objects, []);
    assert.deepEqual(page.prefixes, []);
    assert.equal(page.cursor, null);
  });

  await t.test('multipart create, part, complete and abort have the expected shapes', async () => {
    reset((request) => {
      if (request.method === 'POST' && request.url.endsWith('?uploads')) {
        return xml(
          '<InitiateMultipartUploadResult><Bucket>my-bucket</Bucket><Key>big.bin</Key><UploadId>upload/id</UploadId></InitiateMultipartUploadResult>',
        );
      }
      if (request.method === 'PUT' && request.url.includes('partNumber=')) {
        return new Response(null, { status: 200, headers: { etag: '"part-1"' } });
      }
      if (request.method === 'POST' && request.url.includes('uploadId=')) {
        return xml(
          '<CompleteMultipartUploadResult><Bucket>my-bucket</Bucket><Key>big.bin</Key><ETag>&quot;done&quot;</ETag></CompleteMultipartUploadResult>',
        );
      }
      if (request.method === 'HEAD') {
        return new Response(null, {
          status: 200,
          headers: { 'content-length': '5', etag: '"done"', 'x-amz-meta-midoriuploadid': 'midori-1' },
        });
      }
      if (request.method === 'DELETE') return new Response(null, { status: 204 });
      return new Response(null, { status: 500 });
    });

    const s3 = backend();
    const uploadId = await s3.createMultipart('big.bin', {
      contentType: 'application/octet-stream',
      customMetadata: { midoriUploadId: 'midori-1' },
    });
    assert.equal(uploadId, 'upload/id');

    const create = state.requests[0];
    assert.equal(create.method, 'POST');
    assert.equal(create.headers.get('content-type'), 'application/octet-stream');
    assert.equal(create.headers.get('x-amz-meta-midoriuploadid'), 'midori-1');

    const part = await s3.uploadPart('big.bin', uploadId, 1, new TextEncoder().encode('hello').buffer, 5);
    assert.deepEqual(part, { partNumber: 1, etag: 'part-1' });
    const upload = requestsOf('PUT')[0];
    assert.ok(upload.url.includes('partNumber=1'));
    assert.ok(upload.url.includes('uploadId=upload%2Fid'));
    assert.equal(upload.body, 'hello');
    assert.equal(upload.headers.get('content-length'), '5');

    const meta = await s3.completeMultipart('big.bin', uploadId, [part]);
    const complete = state.requests.find((request) => request.method === 'POST' && request.url.includes('uploadId='));
    assert.ok(complete.url.includes('uploadId=upload%2Fid'));
    assert.equal(complete.headers.get('content-type'), 'application/xml');
    assert.ok(complete.body.startsWith('<CompleteMultipartUpload>'));
    assert.ok(complete.body.includes('<PartNumber>1</PartNumber>'));
    assert.ok(complete.body.includes('<ETag>"part-1"</ETag>'));
    assert.equal(state.requests.at(-1).method, 'HEAD');
    assert.equal(meta.revision, 'midori-1');

    await s3.abortMultipart('big.bin', uploadId);
    const abort = requestsOf('DELETE').at(-1);
    assert.ok(abort.url.includes('uploadId=upload%2Fid'));
  });

  await t.test('delete uses DELETE for one key and a checksummed DeleteObjects for arrays', async () => {
    reset(() => new Response(null, { status: 204 }));
    await backend().delete('one.txt');
    assert.equal(state.requests[0].method, 'DELETE');
    assert.equal(state.requests[0].url, 'https://s3.us-east-1.amazonaws.com/my-bucket/one.txt');

    reset(() => xml('<DeleteResult></DeleteResult>'));
    await backend().delete(['a.txt', 'b c.txt']);
    const request = state.requests[0];
    assert.equal(request.method, 'POST');
    assert.ok(request.url.endsWith('?delete'));
    assert.equal(request.headers.get('content-type'), 'application/xml');
    assert.equal(request.headers.get('x-amz-checksum-sha256'), createHash('sha256').update(request.body).digest('base64'));
    assert.ok(request.body.startsWith('<Delete>'));
    assert.ok(request.body.includes('<Object><Key>a.txt</Key></Object>'));
    assert.ok(request.body.includes('<Object><Key>b c.txt</Key></Object>'));
  });

  await t.test('copy sends copy-source, metadata directive and replacement metadata', async () => {
    reset((request) => {
      if (request.method === 'PUT') {
        return xml(
          '<CopyObjectResult><ETag>&quot;copy-etag&quot;</ETag><LastModified>2025-01-04T00:00:00.000Z</LastModified></CopyObjectResult>',
        );
      }
      return new Response(null, {
        status: 200,
        headers: {
          'content-length': '9',
          'content-type': 'text/plain',
          etag: '"copy-etag"',
          'x-amz-meta-foo': 'bar',
        },
      });
    });

    const meta = await backend().copy('source folder/key.txt', 'dest file.txt', {
      contentType: 'text/plain',
      customMetadata: { Foo: 'bar' },
    });

    const [put] = requestsOf('PUT');
    assert.equal(put.url, 'https://s3.us-east-1.amazonaws.com/my-bucket/dest%20file.txt');
    assert.equal(put.headers.get('x-amz-copy-source'), '/my-bucket/source%20folder/key.txt');
    assert.equal(put.headers.get('x-amz-metadata-directive'), 'REPLACE');
    assert.equal(put.headers.get('content-type'), 'text/plain');
    assert.equal(put.headers.get('x-amz-meta-foo'), 'bar');
    assert.equal(state.requests.at(-1).method, 'HEAD');
    assert.equal(meta.key, 'dest file.txt');
    assert.equal(meta.revision, '"copy-etag"');
  });

  await t.test('session tokens are sent and signed', async () => {
    reset(() => new Response(null, { status: 200, headers: { 'content-length': '0' } }));
    const s3 = backend({}, { ...credentials, sessionToken: 'session-token-value' });
    await s3.head('token.bin');

    const request = state.requests[0];
    assert.equal(request.headers.get('x-amz-security-token'), 'session-token-value');
    assert.ok(signedHeaders(request.headers.get('authorization')).includes('x-amz-security-token'));
  });

  await t.test('transient 5xx is retried once for replayable requests', async () => {
    let calls = 0;
    reset(() => {
      calls += 1;
      return calls === 1
        ? new Response('busy', { status: 503 })
        : new Response(null, { status: 200, headers: { 'content-length': '1', etag: '"v"' } });
    });
    const meta = await backend().head('retry.txt');
    assert.ok(meta);
    assert.equal(calls, 2);
    assert.equal(state.requests.length, 2);
  });

  await t.test('non-2xx responses throw with the parsed S3 code and message', async () => {
    reset(() =>
      xml(
        '<Error><Code>AccessDenied</Code><Message>Access Denied</Message><Resource>/my-bucket/x</Resource><RequestId>req-1</RequestId></Error>',
        403,
      ),
    );

    await assert.rejects(backend().head('x'), (error) => {
      assert.equal(error.name, 'S3Error');
      assert.equal(error.status, 403);
      assert.equal(error.code, 'AccessDenied');
      assert.match(error.message, /AccessDenied/);
      assert.match(error.message, /Access Denied/);
      assert.ok(!error.message.includes(credentials.secretAccessKey));
      return true;
    });

    reset(() => new Response('<Error><Code>InternalError</Code><Message>boom</Message></Error>', { status: 500 }));
    await assert.rejects(backend().delete('y'), /InternalError/);
  });
});
