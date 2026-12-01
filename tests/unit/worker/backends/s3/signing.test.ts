import { describe, expect, it } from 'vitest';
import {
  canonicalizeS3Request,
  encodeS3Component,
  encodeS3Path,
  presignS3Get,
  type S3Credentials,
  sha256Base64,
  sha256Hex,
  signS3Headers,
} from '../../../../../worker/backends/s3/signing';

const EMPTY_SHA256 = 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855';

const AWS_CREDENTIALS: S3Credentials = {
  accessKeyId: 'AKIAIOSFODNN7EXAMPLE',
  secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY',
};

describe('encodeS3Component', () => {
  it('leaves unreserved characters and encodes reserved characters with uppercase hex', () => {
    expect(encodeS3Component('AZaz09-._~')).toBe('AZaz09-._~');
    expect(encodeS3Component('a b')).toBe('a%20b');
    expect(encodeS3Component('+')).toBe('%2B');
    expect(encodeS3Component('*')).toBe('%2A');
    expect(encodeS3Component('%')).toBe('%25');
    expect(encodeS3Component('/')).toBe('%2F');
    expect(encodeS3Component('?&=#')).toBe('%3F%26%3D%23');
  });

  it('encodes UTF-8 bytes and keeps an empty string empty', () => {
    expect(encodeS3Component('报')).toBe('%E6%8A%A5');
    expect(encodeS3Component('🌱')).toBe('%F0%9F%8C%B1');
    expect(encodeS3Component('')).toBe('');
  });
});

describe('encodeS3Path', () => {
  it('preserves slash separators, encodes segments and escapes dot segments', () => {
    expect(encodeS3Path('a/b c/d.txt')).toBe('a/b%20c/d.txt');
    expect(encodeS3Path('/leading')).toBe('/leading');
    expect(encodeS3Path('')).toBe('');
    expect(encodeS3Path('.')).toBe('%2E');
    expect(encodeS3Path('..')).toBe('%2E%2E');
    expect(encodeS3Path('a/../b')).toBe('a/%2E%2E/b');
  });
});

describe('hashing helpers', () => {
  it('hashes strings and bytes to hex', async () => {
    expect(await sha256Hex('')).toBe(EMPTY_SHA256);
    expect(await sha256Hex(new Uint8Array(0))).toBe(EMPTY_SHA256);
    expect(await sha256Hex('abc')).toBe('ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad');
    const text = 'héllo';
    expect(await sha256Hex(text)).toBe(await sha256Hex(new TextEncoder().encode(text)));
  });

  it('hashes to base64', async () => {
    expect(await sha256Base64('abc')).toBe('ungWv48Bz+pBQUDeXa4iI7ADYaOWF3qctBD/YfIAFa0=');
    expect(await sha256Base64('')).toBe('47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=');
  });
});

describe('canonicalizeS3Request', () => {
  it('builds a canonical request with sorted query and headers', () => {
    const headers = new Headers({
      'X-Test': '  a   b  ',
      Host: 'ignored.example.com',
      Authorization: 'Bearer ignored',
    });
    const { canonicalRequest, signedHeaders } = canonicalizeS3Request(
      'get',
      'https://bucket.s3.example.com/k/a%20b.txt?z=1&a=2&a=1&empty',
      headers,
      EMPTY_SHA256,
    );
    expect(signedHeaders).toBe('host;x-test');
    expect(canonicalRequest).toBe(
      ['GET', '/k/a%20b.txt', 'a=1&a=2&empty=&z=1', 'host:bucket.s3.example.com', 'x-test:a b', '', 'host;x-test', EMPTY_SHA256].join('\n'),
    );
  });

  it('encodes query names and values, sorts duplicate values and normalizes an empty path', () => {
    const { canonicalRequest } = canonicalizeS3Request('PUT', 'https://b.example.com/?b=2&a=%E6%8A%A5&a=z', new Headers(), 'HASH');
    expect(canonicalRequest.split('\n')[1]).toBe('/');
    expect(canonicalRequest.split('\n')[2]).toBe('a=%E6%8A%A5&a=z&b=2');
    expect(canonicalizeS3Request('GET', 'https://b.example.com?x=1', new Headers(), 'H').canonicalRequest.split('\n')[1]).toBe('/');
  });

  it('rejects invalid percent escapes and relative URLs', () => {
    expect(() => canonicalizeS3Request('GET', 'https://b.example.com/%E0%A4%A', new Headers(), 'H')).toThrow(TypeError);
    expect(() => canonicalizeS3Request('GET', 'https://b.example.com/?q=%E0%A4%A', new Headers(), 'H')).toThrow(TypeError);
    expect(() => canonicalizeS3Request('GET', '/relative/path', new Headers(), 'H')).toThrow(TypeError);
  });
});

describe('signS3Headers', () => {
  it('reproduces the AWS documentation GET object signature', async () => {
    const headers = await signS3Headers({
      url: 'https://examplebucket.s3.amazonaws.com/test.txt',
      method: 'GET',
      headers: { range: 'bytes=0-9' },
      region: 'us-east-1',
      credentials: AWS_CREDENTIALS,
      now: new Date('2013-05-24T00:00:00Z'),
      payloadHash: EMPTY_SHA256,
    });
    expect(headers.get('x-amz-date')).toBe('20130524T000000Z');
    expect(headers.get('x-amz-content-sha256')).toBe(EMPTY_SHA256);
    expect(headers.get('authorization')).toBe(
      'AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE/20130524/us-east-1/s3/aws4_request,' +
        'SignedHeaders=host;range;x-amz-content-sha256;x-amz-date,' +
        'Signature=f0e8bdb87c964420e857bd35b5d6ed310bd44f0170aba48dd91039c6036bdb41',
    );
  });

  it('defaults to UNSIGNED-PAYLOAD and honours a caller supplied payload hash header', async () => {
    const unsigned = await signS3Headers({
      url: 'https://bucket.example.com/key',
      method: 'put',
      region: 'auto',
      credentials: AWS_CREDENTIALS,
      now: new Date('2024-01-02T03:04:05Z'),
    });
    expect(unsigned.get('x-amz-content-sha256')).toBe('UNSIGNED-PAYLOAD');
    expect(unsigned.get('authorization')).toMatch(
      /^AWS4-HMAC-SHA256 Credential=AKIAIOSFODNN7EXAMPLE\/20240102\/auto\/s3\/aws4_request,SignedHeaders=host;x-amz-content-sha256;x-amz-date,Signature=[0-9a-f]{64}$/,
    );

    const supplied = await signS3Headers({
      url: 'https://bucket.example.com/key',
      method: 'PUT',
      headers: { 'x-amz-content-sha256': 'abc123' },
      region: 'us-east-1',
      credentials: AWS_CREDENTIALS,
      now: new Date('2024-01-02T03:04:05Z'),
    });
    expect(supplied.get('x-amz-content-sha256')).toBe('abc123');
  });

  it('replaces any caller supplied authorization header', async () => {
    const headers = await signS3Headers({
      url: 'https://bucket.example.com/key',
      method: 'GET',
      headers: { authorization: 'old', 'x-custom': 'v' },
      region: 'us-east-1',
      credentials: AWS_CREDENTIALS,
      now: new Date('2024-01-02T03:04:05Z'),
    });
    expect(headers.get('authorization')).not.toBe('old');
    expect(headers.get('authorization')).toContain('x-custom');
  });

  it('adds and signs a session token, and removes a stale one', async () => {
    const withToken = await signS3Headers({
      url: 'https://bucket.example.com/key',
      method: 'GET',
      region: 'us-east-1',
      credentials: { ...AWS_CREDENTIALS, sessionToken: 'session-token' },
      now: new Date('2024-01-02T03:04:05Z'),
    });
    expect(withToken.get('x-amz-security-token')).toBe('session-token');
    expect(withToken.get('authorization')).toContain('x-amz-security-token');

    const withoutToken = await signS3Headers({
      url: 'https://bucket.example.com/key',
      method: 'GET',
      headers: { 'x-amz-security-token': 'stale' },
      region: 'us-east-1',
      credentials: AWS_CREDENTIALS,
      now: new Date('2024-01-02T03:04:05Z'),
    });
    expect(withoutToken.get('x-amz-security-token')).toBeNull();
  });

  it('changes the signature with the region, date and secret', async () => {
    const sign = (overrides: Partial<Parameters<typeof signS3Headers>[0]>) =>
      signS3Headers({
        url: 'https://bucket.example.com/key',
        method: 'GET',
        region: 'us-east-1',
        credentials: AWS_CREDENTIALS,
        now: new Date('2024-01-02T03:04:05Z'),
        ...overrides,
      }).then((headers) => headers.get('authorization')!.split('Signature=')[1]);

    const [base, otherRegion, otherDate, otherSecret] = await Promise.all([
      sign({}),
      sign({ region: 'eu-west-1' }),
      sign({ now: new Date('2024-01-02T03:04:06Z') }),
      sign({ credentials: { ...AWS_CREDENTIALS, secretAccessKey: 'other' } }),
    ]);
    expect(new Set([base, otherRegion, otherDate, otherSecret]).size).toBe(4);
  });

  it('rejects invalid signing dates', async () => {
    await expect(
      signS3Headers({
        url: 'https://bucket.example.com/key',
        method: 'GET',
        region: 'us-east-1',
        credentials: AWS_CREDENTIALS,
        now: new Date(Number.NaN),
      }),
    ).rejects.toThrow(TypeError);
  });
});

it('reproduces the AWS query-string signature for a presigned GET', async () => {
  const url = new URL(
    await presignS3Get(
      'https://examplebucket.s3.amazonaws.com/test.txt',
      'us-east-1',
      AWS_CREDENTIALS,
      86_400,
      new Date('2013-05-24T00:00:00Z'),
    ),
  );
  expect(url.searchParams.get('X-Amz-Signature')).toBe('aeeed9bbccd4d02ee5c0109b86d86835f995330da4c265957d157751f604d404');
});
