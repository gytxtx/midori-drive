import { createHash } from 'node:crypto';
import { beforeEach, describe, expect, it } from 'vitest';
import { S3Backend } from '../../../../worker/backends/s3/backend';
import { S3Client, type S3ClientOptions, S3Error } from '../../../../worker/backends/s3/client';
import type { S3Credentials } from '../../../../worker/backends/s3/signing';
import { createFakeS3Endpoint, type RecordedS3Request, s3Xml } from '../../../helpers/s3';

const credentials: S3Credentials = { accessKeyId: 'AKIDEXAMPLE', secretAccessKey: 'very-secret-key' };
const fixedNow = () => new Date('2025-01-01T00:00:00Z');
const fake = createFakeS3Endpoint();

function backend(overrides: Partial<S3ClientOptions> = {}, creds: S3Credentials = credentials): S3Backend {
  return new S3Backend(
    new S3Client({
      endpoint: 'https://s3.us-east-1.amazonaws.com',
      region: 'us-east-1',
      bucket: 'my-bucket',
      addressingMode: 'path',
      credentials: creds,
      fetch: fake.fetch,
      now: fixedNow,
      ...overrides,
    }),
  );
}

function signedHeaders(request: RecordedS3Request): string[] {
  const authorization = request.headers.get('authorization');
  expect(authorization).toBeTruthy();
  const match = /SignedHeaders=([^,]+)/.exec(authorization!);
  expect(match).toBeTruthy();
  return match![1]!.split(';');
}

beforeEach(() => {
  fake.reset();
});

describe('S3Backend against a fake S3 endpoint', () => {
  it('signs host, content hash and date for a path-style HEAD', async () => {
    fake.reset(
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
    expect(meta).toBeTruthy();
    expect(fake.requests).toHaveLength(1);
    const request = fake.requests[0]!;
    expect(request.method).toBe('HEAD');
    expect(request.url).toBe('https://s3.us-east-1.amazonaws.com/my-bucket/a/b%20c.txt');

    expect(request.headers.get('authorization')).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE\/\d{8}\/us-east-1\/s3\/aws4_request,SignedHeaders=[^,]+,Signature=[0-9a-f]{64}$/,
    );
    const signed = signedHeaders(request);
    expect(signed).toContain('host');
    expect(signed).toContain('x-amz-content-sha256');
    expect(signed).toContain('x-amz-date');
    expect(request.headers.get('x-amz-content-sha256')).toBe('UNSIGNED-PAYLOAD');

    expect(meta).toEqual({
      key: 'a/b c.txt',
      size: 4,
      revision: 'e1',
      etag: '"e1"',
      contentType: 'text/plain',
      uploaded: new Date('Wed, 01 Jan 2025 00:00:00 GMT'),
      customMetadata: {},
    });
  });

  it('keeps the bucket out of the path in virtual-host mode', async () => {
    fake.reset(() => new Response(null, { status: 200, headers: { 'content-length': '1', etag: '"v"' } }));

    const meta = await backend({ addressingMode: 'virtual-host' }).head('dir/file.txt');
    expect(meta).toBeTruthy();
    expect(fake.requests[0]!.url).toBe('https://my-bucket.s3.us-east-1.amazonaws.com/dir/file.txt');
    expect(fake.requests[0]!.url).not.toContain('/my-bucket/');
  });

  it('lower-cases metadata on PUT and reads the revision back through HEAD', async () => {
    fake.reset((request) =>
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

    const put = fake.calls('PUT')[0];
    expect(put).toBeTruthy();
    expect(put!.headers.get('content-type')).toBe('text/plain');
    expect(put!.headers.get('x-amz-meta-foo')).toBe('Bar');
    expect(put!.headers.get('x-amz-meta-midoriuploadid')).toBe('write-9');
    expect(put!.body).toBe('hello');

    const signed = signedHeaders(put!);
    expect(signed).toContain('content-type');
    expect(signed).toContain('x-amz-meta-foo');
    expect(signed).toContain('x-amz-meta-midoriuploadid');

    expect(fake.last().method).toBe('HEAD');
    expect(meta.revision).toBe('write-9');
    expect(meta.customMetadata.foo).toBe('Bar');
    expect(meta.customMetadata.midoriuploadid).toBe('write-9');
    expect(meta.contentType).toBe('text/plain');
    expect(meta.size).toBe(5);
  });

  it('lower-cases HEAD metadata keys and prefers the write id over the ETag', async () => {
    fake.reset(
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
    expect(meta).toBeTruthy();
    expect(meta!.etag).toBe('"fallback"');
    expect(meta!.revision).toBe('write-abc');
    expect(meta!.customMetadata).toEqual({ midoriuploadid: 'write-abc', 'mixed-case': 'Value' });
  });

  it('buffers the body and signs its SHA-256 when signPayload is enabled', async () => {
    fake.reset((request) =>
      request.method === 'PUT'
        ? new Response(null, { status: 200 })
        : new Response(null, { status: 200, headers: { 'content-length': '5' } }),
    );

    await backend({ signPayload: true }).put('signed.bin', new TextEncoder().encode('hello'));
    const put = fake.calls('PUT')[0]!;
    expect(put.headers.get('x-amz-content-sha256')).toBe(createHash('sha256').update('hello').digest('hex'));
    expect(put.body).toBe('hello');
  });

  it('sends a range header, returns the body and maps 404 to null for GET and HEAD', async () => {
    fake.reset((request) => {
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
    expect(object).toBeTruthy();
    expect(fake.requests[0]!.headers.get('range')).toBe('bytes=2-4');
    expect(await new Response(object!.body).text()).toBe('hello');
    expect(object!.meta.revision).toBe('range-etag');

    expect(await backend().get('missing')).toBeNull();
    expect(await backend().head('missing')).toBeNull();
  });

  it('parses URL-encoded keys, prefixes and the continuation token', async () => {
    fake.reset(() =>
      s3Xml(`<?xml version="1.0" encoding="UTF-8"?>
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
    const request = fake.requests[0]!;
    expect(request.method).toBe('GET');
    expect(request.url).toContain('list-type=2');
    expect(request.url).toContain('encoding-type=url');
    expect(request.url).toContain('prefix=folder%2F');
    expect(request.url).toContain('delimiter=%2F');
    expect(request.url).toContain('max-keys=25');

    expect(page.objects).toHaveLength(2);
    expect(page.objects[0]).toEqual({
      key: 'folder/file one.txt',
      size: 12,
      revision: 'etag-1',
      etag: '"etag-1"',
      contentType: null,
      uploaded: new Date('2025-01-02T03:04:05.000Z'),
      customMetadata: {},
    });
    expect(page.prefixes).toEqual(['folder/sub/', 'folder/other/']);
    expect(page.cursor).toBe('next-token');
  });

  it('ends list pagination cleanly without a continuation token', async () => {
    fake.reset(() =>
      s3Xml(`<ListBucketResult>
      <IsTruncated>false</IsTruncated>
      <KeyCount>0</KeyCount>
    </ListBucketResult>`),
    );

    const page = await backend().list({ prefix: '', limit: 10 });
    expect(page.objects).toEqual([]);
    expect(page.prefixes).toEqual([]);
    expect(page.cursor).toBeNull();
  });

  it('reports the same unquoted ETag revision from HEAD and a listing', async () => {
    const etag = '"multi-part-etag-2"';
    fake.reset((request) =>
      request.method === 'HEAD'
        ? new Response(null, { status: 200, headers: { 'content-length': '7', etag } })
        : s3Xml(`<ListBucketResult>
      <IsTruncated>false</IsTruncated>
      <KeyCount>1</KeyCount>
      <Contents>
        <Key>same.txt</Key>
        <LastModified>2025-01-02T03:04:05.000Z</LastModified>
        <ETag>&quot;multi-part-etag-2&quot;</ETag>
        <Size>7</Size>
      </Contents>
    </ListBucketResult>`),
    );

    const s3 = backend();
    const head = await s3.head('same.txt');
    const page = await s3.list({ prefix: '', limit: 1 });
    expect(head?.etag).toBe(etag);
    expect(page.objects[0]?.etag).toBe(etag);
    expect(head?.revision).toBe('multi-part-etag-2');
    expect(page.objects[0]?.revision).toBe(head?.revision);
  });

  it('creates, uploads, completes and aborts multipart uploads with the expected shapes', async () => {
    fake.reset((request) => {
      if (request.method === 'POST' && request.url.endsWith('?uploads')) {
        return s3Xml(
          '<InitiateMultipartUploadResult><Bucket>my-bucket</Bucket><Key>big.bin</Key><UploadId>upload/id</UploadId></InitiateMultipartUploadResult>',
        );
      }
      if (request.method === 'PUT' && request.url.includes('partNumber=')) {
        return new Response(null, { status: 200, headers: { etag: '"part-1"' } });
      }
      if (request.method === 'POST' && request.url.includes('uploadId=')) {
        return s3Xml(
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
    expect(uploadId).toBe('upload/id');

    const create = fake.requests[0]!;
    expect(create.method).toBe('POST');
    expect(create.headers.get('content-type')).toBe('application/octet-stream');
    expect(create.headers.get('x-amz-meta-midoriuploadid')).toBe('midori-1');

    const part = await s3.uploadPart('big.bin', uploadId, 1, new TextEncoder().encode('hello').buffer as ArrayBuffer, 5);
    expect(part).toEqual({ partNumber: 1, etag: 'part-1' });
    const upload = fake.calls('PUT')[0]!;
    expect(upload.url).toContain('partNumber=1');
    expect(upload.url).toContain('uploadId=upload%2Fid');
    expect(upload.body).toBe('hello');
    expect(upload.headers.get('content-length')).toBe('5');

    const meta = await s3.completeMultipart('big.bin', uploadId, [part]);
    const complete = fake.requests.find((request) => request.method === 'POST' && request.url.includes('uploadId='))!;
    expect(complete.url).toContain('uploadId=upload%2Fid');
    expect(complete.headers.get('content-type')).toBe('application/xml');
    expect(complete.body.startsWith('<CompleteMultipartUpload>')).toBe(true);
    expect(complete.body).toContain('<PartNumber>1</PartNumber>');
    expect(complete.body).toContain('<ETag>"part-1"</ETag>');
    expect(fake.last().method).toBe('HEAD');
    expect(meta.revision).toBe('midori-1');

    await s3.abortMultipart('big.bin', uploadId);
    expect(fake.calls('DELETE').at(-1)!.url).toContain('uploadId=upload%2Fid');
  });

  it('treats a provider-expired multipart upload as already aborted', async () => {
    fake.reset(() => s3Xml('<Error><Code>NoSuchUpload</Code><Message>Expired</Message></Error>', 404));
    await expect(backend().abortMultipart('old.bin', 'expired-upload')).resolves.toBeUndefined();
    expect(fake.calls('DELETE')).toHaveLength(1);
  });

  it('deletes one key with DELETE and arrays with a checksummed DeleteObjects', async () => {
    fake.reset(() => new Response(null, { status: 204 }));
    await backend().delete('one.txt');
    expect(fake.requests[0]!.method).toBe('DELETE');
    expect(fake.requests[0]!.url).toBe('https://s3.us-east-1.amazonaws.com/my-bucket/one.txt');

    fake.reset(() => s3Xml('<DeleteResult></DeleteResult>'));
    await backend().delete(['a.txt', 'b c.txt']);
    const request = fake.requests[0]!;
    expect(request.method).toBe('POST');
    expect(request.url.endsWith('?delete')).toBe(true);
    expect(request.headers.get('content-type')).toBe('application/xml');
    expect(request.headers.get('x-amz-checksum-sha256')).toBe(createHash('sha256').update(request.body).digest('base64'));
    expect(request.body.startsWith('<Delete>')).toBe(true);
    expect(request.body).toContain('<Object><Key>a.txt</Key></Object>');
    expect(request.body).toContain('<Object><Key>b c.txt</Key></Object>');
  });

  it('copies with copy-source, metadata directive and replacement metadata', async () => {
    fake.reset((request) => {
      if (request.method === 'PUT') {
        return s3Xml(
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

    const put = fake.calls('PUT')[0]!;
    expect(put.url).toBe('https://s3.us-east-1.amazonaws.com/my-bucket/dest%20file.txt');
    expect(put.headers.get('x-amz-copy-source')).toBe('/my-bucket/source%20folder/key.txt');
    expect(put.headers.get('x-amz-metadata-directive')).toBe('REPLACE');
    expect(put.headers.get('content-type')).toBe('text/plain');
    expect(put.headers.get('x-amz-meta-foo')).toBe('bar');
    expect(fake.last().method).toBe('HEAD');
    expect(meta.key).toBe('dest file.txt');
    expect(meta.revision).toBe('copy-etag');
  });

  it('sends and signs session tokens', async () => {
    fake.reset(() => new Response(null, { status: 200, headers: { 'content-length': '0' } }));
    const s3 = backend({}, { ...credentials, sessionToken: 'session-token-value' });
    await s3.head('token.bin');

    const request = fake.requests[0]!;
    expect(request.headers.get('x-amz-security-token')).toBe('session-token-value');
    expect(signedHeaders(request)).toContain('x-amz-security-token');
  });

  it('retries a transient 5xx once for replayable requests', async () => {
    let calls = 0;
    fake.reset(() => {
      calls += 1;
      return calls === 1
        ? new Response('busy', { status: 503 })
        : new Response(null, { status: 200, headers: { 'content-length': '1', etag: '"v"' } });
    });
    const meta = await backend().head('retry.txt');
    expect(meta).toBeTruthy();
    expect(calls).toBe(2);
    expect(fake.requests).toHaveLength(2);
  });

  it('throws with the parsed S3 code and message for non-2xx responses', async () => {
    fake.reset(() =>
      s3Xml(
        '<Error><Code>AccessDenied</Code><Message>Access Denied</Message><Resource>/my-bucket/x</Resource><RequestId>req-1</RequestId></Error>',
        403,
      ),
    );

    const error = await backend()
      .head('x')
      .catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(S3Error);
    expect(error).toMatchObject({ name: 'S3Error', status: 403, code: 'AccessDenied' });
    const s3Error = error as S3Error;
    expect(s3Error.message).toMatch(/AccessDenied/);
    expect(s3Error.message).toMatch(/Access Denied/);
    expect(s3Error.message).not.toContain(credentials.secretAccessKey);

    fake.reset(() => new Response('<Error><Code>InternalError</Code><Message>boom</Message></Error>', { status: 500 }));
    await expect(backend().delete('y')).rejects.toThrow(/InternalError/);
  });
});
