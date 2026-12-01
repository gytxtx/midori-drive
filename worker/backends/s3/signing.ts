/**
 * Minimal AWS Signature Version 4 signer for S3 requests.
 *
 * Trimmed from the iList S3 driver: no retries, no clock skew handling and no
 * request-object plumbing. The signer only ever sees the URL, the method and
 * the headers that will be sent, so `host` is always derived from the URL and
 * every other header (content-type, x-amz-meta-*, x-amz-security-token) is
 * signed verbatim.
 */
const encoder = new TextEncoder();

export interface S3Credentials {
  accessKeyId: string;
  secretAccessKey: string;
  sessionToken?: string;
}

export interface SignS3HeadersOptions {
  url: string;
  method: string;
  headers?: HeadersInit;
  region: string;
  credentials: S3Credentials;
  now?: Date;
  payloadHash?: string;
}

export interface CanonicalS3Request {
  canonicalRequest: string;
  signedHeaders: string;
}

function toHex(value: ArrayBuffer): string {
  return [...new Uint8Array(value)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function sha256Bytes(value: string | ArrayBuffer | Uint8Array): Promise<Uint8Array> {
  const data = typeof value === 'string' ? encoder.encode(value) : value;
  return new Uint8Array(await crypto.subtle.digest('SHA-256', data));
}

export async function sha256Hex(value: string | ArrayBuffer | Uint8Array): Promise<string> {
  return toHex((await sha256Bytes(value)).buffer as ArrayBuffer);
}

export async function sha256Base64(value: string | ArrayBuffer | Uint8Array): Promise<string> {
  const bytes = await sha256Bytes(value);
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function hmac(key: BufferSource, value: string): Promise<ArrayBuffer> {
  const cryptoKey = await crypto.subtle.importKey('raw', key, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return crypto.subtle.sign('HMAC', cryptoKey, encoder.encode(value));
}

function isUnreserved(byte: number): boolean {
  return (
    (byte >= 0x41 && byte <= 0x5a) ||
    (byte >= 0x61 && byte <= 0x7a) ||
    (byte >= 0x30 && byte <= 0x39) ||
    byte === 0x2d ||
    byte === 0x2e ||
    byte === 0x5f ||
    byte === 0x7e
  );
}

/** Percent-encode a single path segment or query component per SigV4. */
export function encodeS3Component(value: string): string {
  return [...encoder.encode(value)]
    .map((byte) => (isUnreserved(byte) ? String.fromCharCode(byte) : `%${byte.toString(16).toUpperCase().padStart(2, '0')}`))
    .join('');
}

/** Encode an object key, preserving `/` separators between encoded segments. */
export function encodeS3Path(value: string): string {
  return value
    .split('/')
    .map((segment) => {
      if (segment === '.') return '%2E';
      if (segment === '..') return '%2E%2E';
      return encodeS3Component(segment);
    })
    .join('/');
}

function rawPathname(rawUrl: string): string {
  const schemeEnd = rawUrl.indexOf('://');
  if (schemeEnd === -1) throw new TypeError('S3 request URL must be absolute');
  const authorityStart = schemeEnd + 3;
  const queryStart = rawUrl.indexOf('?', authorityStart);
  const fragmentStart = rawUrl.indexOf('#', authorityStart);
  const pathStart = rawUrl.indexOf('/', authorityStart);
  const firstSuffix = [queryStart, fragmentStart].filter((index) => index !== -1).sort((left, right) => left - right)[0];
  if (pathStart === -1 || (firstSuffix !== undefined && pathStart > firstSuffix)) return '/';
  const pathEnd = [queryStart, fragmentStart].filter((index) => index > pathStart).sort((left, right) => left - right)[0];
  return rawUrl.slice(pathStart, pathEnd);
}

function canonicalUri(rawUrl: string): string {
  return rawPathname(rawUrl)
    .split('/')
    .map((segment) => {
      try {
        return encodeS3Component(decodeURIComponent(segment));
      } catch {
        throw new TypeError('S3 request URL contains an invalid encoded path');
      }
    })
    .join('/');
}

function decodeQueryComponent(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    throw new TypeError('S3 request URL contains an invalid encoded query');
  }
}

function canonicalQuery(rawUrl: string): string {
  const queryStart = rawUrl.indexOf('?');
  if (queryStart === -1) return '';
  const fragmentStart = rawUrl.indexOf('#', queryStart);
  const rawQuery = rawUrl.slice(queryStart + 1, fragmentStart === -1 ? undefined : fragmentStart);
  if (!rawQuery) return '';

  return rawQuery
    .split('&')
    .map((parameter) => {
      const separator = parameter.indexOf('=');
      const name = separator === -1 ? parameter : parameter.slice(0, separator);
      const value = separator === -1 ? '' : parameter.slice(separator + 1);
      return [encodeS3Component(decodeQueryComponent(name)), encodeS3Component(decodeQueryComponent(value))] as const;
    })
    .sort(([leftName, leftValue], [rightName, rightValue]) => {
      const left = leftName === rightName ? leftValue : leftName;
      const right = leftName === rightName ? rightValue : rightName;
      return left < right ? -1 : left > right ? 1 : 0;
    })
    .map(([name, value]) => `${name}=${value}`)
    .join('&');
}

function canonicalHeaders(rawUrl: string, requestHeaders: Headers): { headers: string; signedHeaders: string } {
  const values = new Map<string, string>();
  for (const [rawName, rawValue] of requestHeaders.entries()) {
    const name = rawName.toLowerCase();
    if (name === 'authorization' || name === 'host') continue;
    values.set(name, rawValue.trim().replace(/\s+/g, ' '));
  }
  values.set('host', new URL(rawUrl).host.toLowerCase());

  const names = [...values.keys()].sort();
  return {
    headers: names.map((name) => `${name}:${values.get(name)}`).join('\n'),
    signedHeaders: names.join(';'),
  };
}

export function canonicalizeS3Request(method: string, rawUrl: string, requestHeaders: Headers, payloadHash: string): CanonicalS3Request {
  const { headers, signedHeaders } = canonicalHeaders(rawUrl, requestHeaders);
  return {
    canonicalRequest: [method.toUpperCase(), canonicalUri(rawUrl), canonicalQuery(rawUrl), headers, '', signedHeaders, payloadHash].join(
      '\n',
    ),
    signedHeaders,
  };
}

function amzDate(date: Date): string {
  if (Number.isNaN(date.getTime())) throw new TypeError('S3 signing date is invalid');
  return date.toISOString().replace(/[:-]|\.\d{3}/g, '');
}

const SIGV4_ALGORITHM = 'AWS4-HMAC-SHA256';

async function s3Signature(credentials: S3Credentials, region: string, date: string, scope: string, request: string): Promise<string> {
  const stringToSign = [SIGV4_ALGORITHM, date, scope, await sha256Hex(request)].join('\n');
  const dateKey = await hmac(encoder.encode(`AWS4${credentials.secretAccessKey}`), date.slice(0, 8));
  const regionKey = await hmac(dateKey, region);
  const serviceKey = await hmac(regionKey, 's3');
  const signingKey = await hmac(serviceKey, 'aws4_request');
  return toHex(await hmac(signingKey, stringToSign));
}

export async function presignS3Get(
  url: string,
  region: string,
  credentials: S3Credentials,
  expirySeconds: number,
  now: Date,
): Promise<string> {
  const date = amzDate(now);
  const scope = `${date.slice(0, 8)}/${region}/s3/aws4_request`;
  const params = [
    ['X-Amz-Algorithm', SIGV4_ALGORITHM],
    ['X-Amz-Credential', `${credentials.accessKeyId}/${scope}`],
    ['X-Amz-Date', date],
    ['X-Amz-Expires', String(expirySeconds)],
    ['X-Amz-SignedHeaders', 'host'],
  ];
  if (credentials.sessionToken) params.push(['X-Amz-Security-Token', credentials.sessionToken]);
  const query = params.map(([name, value]) => `${name}=${encodeS3Component(value)}`).join('&');
  const unsignedUrl = `${url}?${query}`;
  const { canonicalRequest } = canonicalizeS3Request('GET', unsignedUrl, new Headers(), 'UNSIGNED-PAYLOAD');
  const signature = await s3Signature(credentials, region, date, scope, canonicalRequest);
  return `${unsignedUrl}&X-Amz-Signature=${signature}`;
}

export async function signS3Headers(options: SignS3HeadersOptions): Promise<Headers> {
  const { credentials, region } = options;
  const date = amzDate(options.now ?? new Date());
  const dateStamp = date.slice(0, 8);
  const headers = new Headers(options.headers);
  const payloadHash = options.payloadHash ?? headers.get('x-amz-content-sha256') ?? 'UNSIGNED-PAYLOAD';

  headers.delete('authorization');
  headers.set('x-amz-content-sha256', payloadHash);
  headers.set('x-amz-date', date);
  if (credentials.sessionToken) headers.set('x-amz-security-token', credentials.sessionToken);
  else headers.delete('x-amz-security-token');

  const { canonicalRequest, signedHeaders } = canonicalizeS3Request(options.method, options.url, headers, payloadHash);
  const scope = `${dateStamp}/${region}/s3/aws4_request`;
  const signature = await s3Signature(credentials, region, date, scope, canonicalRequest);

  headers.set(
    'authorization',
    `${SIGV4_ALGORITHM} Credential=${credentials.accessKeyId}/${scope},` + `SignedHeaders=${signedHeaders},Signature=${signature}`,
  );
  return headers;
}
