/**
 * Thin S3 REST client used by `S3Backend`.
 *
 * Payload signing is `UNSIGNED-PAYLOAD` by default: every real deployment is
 * HTTPS, and leaving the body unsigned lets `put` and `uploadPart` stream
 * without buffering. When `signPayload` is true the body is fully buffered so
 * its SHA-256 can be signed; that costs memory proportional to the object (or
 * part) size but is required by some strict third-party S3 implementations.
 */
import { encodeS3Component, encodeS3Path, presignS3Get, type S3Credentials, sha256Base64, sha256Hex, signS3Headers } from './signing';
import {
  escapeXml,
  parseCompleteMultipartUploadResponseXml,
  parseCopyObjectResponseXml,
  parseCreateMultipartUploadResponseXml,
  parseDeleteObjectsResponseXml,
  parseListObjectsV2Xml,
  parseS3ErrorXml,
  type S3ListObjectsResult,
} from './xml';

export type S3AddressingMode = 'path' | 'virtual-host';

export interface S3ClientOptions {
  endpoint: string;
  region: string;
  bucket: string;
  addressingMode: S3AddressingMode;
  credentials: S3Credentials;
  signPayload?: boolean;
  fetch?: typeof fetch;
  now?: () => Date;
}

export interface PutMetadataOptions {
  contentType?: string;
  contentDisposition?: string;
  cacheControl?: string;
  customMetadata?: Record<string, string>;
}

export interface ListObjectsV2Options {
  prefix?: string;
  delimiter?: string;
  continuationToken?: string;
  maxKeys?: number;
}

export type S3CopyOptions = PutMetadataOptions;

const DELETE_OBJECTS_BATCH_SIZE = 1000;
const encoder = new TextEncoder();

export class S3Error extends Error {
  readonly status: number;
  readonly code: string;
  readonly resource: string | null;
  readonly requestId: string | null;

  constructor(status: number, code: string, message: string, resource: string | null = null, requestId: string | null = null) {
    super(`${status} ${code}: ${message}`);
    this.name = 'S3Error';
    this.status = status;
    this.code = code;
    this.resource = resource;
    this.requestId = requestId;
  }

  static async fromResponse(response: Response): Promise<S3Error> {
    const fallback = new S3Error(response.status, `HTTP_${response.status}`, response.statusText || 'S3 request failed');
    let xml: string;
    try {
      xml = await response.text();
    } catch {
      return fallback;
    }
    if (!xml.trim()) return fallback;
    try {
      const parsed = parseS3ErrorXml(xml);
      return new S3Error(response.status, parsed.code, parsed.message, parsed.resource, parsed.requestId);
    } catch {
      return fallback;
    }
  }
}

interface SendOptions {
  headers?: HeadersInit;
  body?: string | ArrayBuffer | Uint8Array | ReadableStream | null;
  allowNotFound?: boolean;
  /** Retry once on network errors or 429/5xx when the body can be replayed. */
  retry?: boolean;
}

const RETRYABLE_STATUS = new Set([429, 500, 502, 503, 504]);

function delay(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function readStreamBytes(stream: ReadableStream): Promise<Uint8Array> {
  const reader = stream.getReader();
  const chunks: Uint8Array[] = [];
  let total = 0;
  try {
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      const chunk = value instanceof Uint8Array ? value : new Uint8Array(value as ArrayBuffer);
      chunks.push(chunk);
      total += chunk.byteLength;
    }
  } finally {
    reader.releaseLock();
  }
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }
  return bytes;
}

function metadataHeaders(options?: PutMetadataOptions): Headers {
  const headers = new Headers();
  if (options?.contentType) headers.set('content-type', options.contentType);
  if (options?.contentDisposition) headers.set('content-disposition', options.contentDisposition);
  if (options?.cacheControl) headers.set('cache-control', options.cacheControl);
  for (const [rawName, value] of Object.entries(options?.customMetadata ?? {})) {
    const name = rawName.toLowerCase().replace(/^x-amz-meta-/, '');
    if (!name) continue;
    headers.set(`x-amz-meta-${name}`, value);
  }
  return headers;
}

function quoteEtag(etag: string): string {
  const unquoted = etag.length >= 2 && etag.startsWith('"') && etag.endsWith('"') ? etag.slice(1, -1) : etag;
  return `"${unquoted}"`;
}

/** Wraps a stream with a known length so Workers can send Content-Length. */
function withContentLength(body: ReadableStream | ArrayBuffer, contentLength?: number): ReadableStream | ArrayBuffer {
  if (contentLength === undefined || !(body instanceof ReadableStream)) return body;
  const Fixed = (
    globalThis as {
      FixedLengthStream?: new (length: number) => TransformStream<Uint8Array, Uint8Array>;
    }
  ).FixedLengthStream;
  return Fixed ? body.pipeThrough(new Fixed(contentLength)) : body;
}

export class S3Client {
  private readonly endpoint: URL;
  private readonly region: string;
  private readonly bucket: string;
  private readonly addressingMode: S3AddressingMode;
  private readonly credentials: S3Credentials;
  private readonly signPayload: boolean;
  private readonly fetcher: typeof fetch;
  private readonly now: () => Date;

  constructor(options: S3ClientOptions) {
    this.endpoint = new URL(options.endpoint);
    this.endpoint.search = '';
    this.endpoint.hash = '';
    this.region = options.region;
    this.bucket = options.bucket;
    this.addressingMode = options.addressingMode;
    this.credentials = options.credentials;
    this.signPayload = options.signPayload ?? false;
    this.fetcher = options.fetch ?? ((input, init) => fetch(input, init));
    this.now = options.now ?? (() => new Date());

    if (!this.bucket) throw new TypeError('S3 bucket is required');
    if (!this.region) throw new TypeError('S3 region is required');
    if (options.addressingMode !== 'path' && options.addressingMode !== 'virtual-host') {
      throw new TypeError('S3 addressingMode must be "path" or "virtual-host"');
    }
  }

  async listObjectsV2(options: ListObjectsV2Options = {}): Promise<S3ListObjectsResult> {
    const query: Array<[string, string]> = [
      ['list-type', '2'],
      ['encoding-type', 'url'],
    ];
    if (options.prefix !== undefined) query.push(['prefix', options.prefix]);
    if (options.delimiter !== undefined) query.push(['delimiter', options.delimiter]);
    if (options.continuationToken !== undefined) query.push(['continuation-token', options.continuationToken]);
    if (options.maxKeys !== undefined) query.push(['max-keys', String(options.maxKeys)]);

    const url = `${this.requestUrl()}?${query.map(([name, value]) => `${encodeS3Component(name)}=${encodeS3Component(value)}`).join('&')}`;
    const response = await this.send('GET', url, { retry: true });
    return parseListObjectsV2Xml(await response.text());
  }

  headObject(key: string): Promise<Response | null> {
    return this.send('HEAD', this.requestUrl(key), { allowNotFound: true, retry: true });
  }

  async presignDownload(key: string, expirySeconds: number, now: Date): Promise<string | null> {
    if (this.endpoint.protocol !== 'https:' || key.split('/').some((segment) => segment === '.' || segment === '..')) return null;
    return presignS3Get(this.requestUrl(key), this.region, this.credentials, expirySeconds, now);
  }

  getObject(key: string, range?: { offset: number; length: number }): Promise<Response | null> {
    const headers = new Headers();
    if (range !== undefined) {
      if (!Number.isInteger(range.offset) || range.offset < 0) throw new RangeError('S3 range offset must be a non-negative integer');
      if (!Number.isInteger(range.length) || range.length <= 0) throw new RangeError('S3 range length must be a positive integer');
      headers.set('range', `bytes=${range.offset}-${range.offset + range.length - 1}`);
    }
    return this.send('GET', this.requestUrl(key), { headers, allowNotFound: true, retry: true });
  }

  putObject(key: string, body: ReadableStream | Uint8Array, options?: PutMetadataOptions): Promise<Response> {
    return this.send('PUT', this.requestUrl(key), { headers: metadataHeaders(options), body, retry: true });
  }

  deleteObject(key: string): Promise<Response> {
    return this.send('DELETE', this.requestUrl(key), { retry: true });
  }

  async deleteObjects(keys: string[]): Promise<void> {
    if (keys.length === 0) return;
    const unique = [...new Set(keys)];

    for (let offset = 0; offset < unique.length; offset += DELETE_OBJECTS_BATCH_SIZE) {
      const chunk = unique.slice(offset, offset + DELETE_OBJECTS_BATCH_SIZE);
      const body = `<Delete><Quiet>true</Quiet>${chunk.map((key) => `<Object><Key>${escapeXml(key)}</Key></Object>`).join('')}</Delete>`;
      const response = await this.send('POST', `${this.requestUrl()}?delete`, {
        headers: {
          'content-type': 'application/xml',
          // DeleteObjects requires a checksum. SHA-256 is available in both
          // Workers and Node, unlike MD5 in the WebCrypto subset.
          'x-amz-checksum-sha256': await sha256Base64(body),
        },
        body,
        retry: true,
      });
      const xml = await response.text();
      const errors = parseDeleteObjectsResponseXml(xml);
      if (errors.length > 0) {
        const first = errors[0]!;
        throw new S3Error(502, first.code, first.message, first.resource, first.requestId);
      }
    }
  }

  async createMultipartUpload(key: string, options?: PutMetadataOptions): Promise<string> {
    const response = await this.send('POST', `${this.requestUrl(key)}?uploads`, {
      headers: metadataHeaders(options),
    });
    return parseCreateMultipartUploadResponseXml(await response.text()).uploadId;
  }

  async uploadPart(
    key: string,
    uploadId: string,
    partNumber: number,
    body: ReadableStream | ArrayBuffer,
    contentLength?: number,
  ): Promise<{ etag: string }> {
    if (!Number.isInteger(partNumber) || partNumber <= 0) {
      throw new RangeError('S3 multipart part number must be a positive integer');
    }
    const headers = new Headers();
    if (contentLength !== undefined) {
      if (!Number.isSafeInteger(contentLength) || contentLength < 0) {
        throw new RangeError('S3 multipart part length must be a non-negative integer');
      }
      headers.set('content-length', String(contentLength));
    }
    const url = `${this.requestUrl(key)}?partNumber=${encodeS3Component(String(partNumber))}&uploadId=${encodeS3Component(uploadId)}`;
    const response = await this.send('PUT', url, { headers, body: withContentLength(body, contentLength), retry: true });
    const etag = response.headers.get('etag')?.trim();
    if (!etag) throw new Error('S3 upload part response is missing ETag');
    return { etag };
  }

  async completeMultipartUpload(
    key: string,
    uploadId: string,
    parts: ReadonlyArray<{ partNumber: number; etag: string }>,
  ): Promise<{ etag: string }> {
    const sorted = [...parts].sort((left, right) => left.partNumber - right.partNumber);
    const seen = new Set<number>();
    for (const part of sorted) {
      if (!Number.isInteger(part.partNumber) || part.partNumber <= 0 || seen.has(part.partNumber)) {
        throw new RangeError('S3 multipart part numbers must be unique positive integers');
      }
      if (!part.etag) throw new TypeError('S3 multipart part ETag is required');
      seen.add(part.partNumber);
    }

    const body = `<CompleteMultipartUpload>${sorted
      .map((part) => `<Part><PartNumber>${part.partNumber}</PartNumber><ETag>${escapeXml(quoteEtag(part.etag))}</ETag></Part>`)
      .join('')}</CompleteMultipartUpload>`;
    const url = `${this.requestUrl(key)}?uploadId=${encodeS3Component(uploadId)}`;
    const response = await this.send('POST', url, {
      headers: { 'content-type': 'application/xml' },
      body,
    });
    const parsed = parseCompleteMultipartUploadResponseXml(await response.text());
    if (parsed.kind === 'error') {
      throw new S3Error(response.status, parsed.error.code, parsed.error.message, parsed.error.resource, parsed.error.requestId);
    }
    return { etag: parsed.etag };
  }

  abortMultipartUpload(key: string, uploadId: string): Promise<Response> {
    return this.send('DELETE', `${this.requestUrl(key)}?uploadId=${encodeS3Component(uploadId)}`, { retry: true });
  }

  async copyObject(sourceKey: string, destinationKey: string, options?: S3CopyOptions): Promise<Response> {
    const headers = metadataHeaders(options);
    headers.set('x-amz-copy-source', `/${encodeS3Component(this.bucket)}/${encodeS3Path(sourceKey)}`);
    headers.set('x-amz-metadata-directive', 'REPLACE');

    const response = await this.send('PUT', this.requestUrl(destinationKey), { headers, retry: true });
    const parsed = parseCopyObjectResponseXml(await response.text());
    if (parsed.kind === 'error') {
      throw new S3Error(response.status, parsed.error.code, parsed.error.message, parsed.error.resource, parsed.error.requestId);
    }
    return response;
  }

  private requestUrl(key?: string): string {
    const url = new URL(this.endpoint.toString());
    const trimmed = url.pathname === '/' ? '' : url.pathname.replace(/\/+$/, '');
    const keyPath = key === undefined ? '' : `/${encodeS3Path(key)}`;

    if (this.addressingMode === 'virtual-host') {
      if (!url.hostname.startsWith(`${this.bucket}.`)) {
        url.hostname = `${this.bucket}.${url.hostname}`;
      }
      return `${url.origin}${`${trimmed}${keyPath}` || '/'}`;
    }

    const basePath = trimmed.endsWith(`/${this.bucket}`) ? trimmed : `${trimmed}/${encodeS3Component(this.bucket)}`;
    return `${url.origin}${basePath}${keyPath}`;
  }

  private async send(method: string, url: string, init: SendOptions & { allowNotFound: true }): Promise<Response | null>;
  private async send(method: string, url: string, init?: SendOptions): Promise<Response>;
  private async send(method: string, url: string, init: SendOptions = {}): Promise<Response | null> {
    let body = init.body ?? null;
    let payloadHash = 'UNSIGNED-PAYLOAD';

    if (this.signPayload) {
      if (body === null) {
        payloadHash = await sha256Hex('');
      } else if (typeof body === 'string') {
        payloadHash = await sha256Hex(body);
      } else if (body instanceof Uint8Array) {
        payloadHash = await sha256Hex(body);
      } else if (body instanceof ArrayBuffer) {
        payloadHash = await sha256Hex(new Uint8Array(body));
      } else {
        const bytes = await readStreamBytes(body);
        body = bytes;
        payloadHash = await sha256Hex(bytes);
      }
    }

    const headers = await signS3Headers({
      url,
      method,
      headers: init.headers,
      region: this.region,
      credentials: this.credentials,
      now: this.now(),
      payloadHash,
    });

    const replayable = !(body instanceof ReadableStream);
    let attempt = 0;
    for (;;) {
      let response: Response;
      try {
        response = await this.fetcher(url, {
          method,
          headers,
          body: body as BodyInit | null,
          redirect: 'manual',
        });
      } catch (error) {
        if (init.retry && replayable && attempt < 1) {
          attempt += 1;
          await delay(100);
          continue;
        }
        throw error;
      }

      if (init.retry && replayable && RETRYABLE_STATUS.has(response.status) && attempt < 1) {
        void response.body?.cancel();
        attempt += 1;
        await delay(100);
        continue;
      }
      if (response.status >= 300 && response.status < 400) {
        void response.body?.cancel();
        throw new S3Error(502, 'S3_REDIRECT_BLOCKED', 'S3 endpoint redirected unexpectedly');
      }
      if (response.status === 404 && init.allowNotFound) {
        void response.body?.cancel();
        return null;
      }
      if (!response.ok) throw await S3Error.fromResponse(response);
      return response;
    }
  }
}

export type { S3ListedObject, S3ListObjectsResult } from './xml';
