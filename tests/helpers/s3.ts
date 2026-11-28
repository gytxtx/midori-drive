/**
 * Fake S3 endpoint used by `tests/integration/backends/s3/adapter.test.ts`.
 *
 * The adapter is constructed with `S3Client({ fetch, now })` so no global state
 * is patched and files can run in parallel with the rest of the suite.
 */

export interface RecordedS3Request {
  method: string;
  url: string;
  headers: Headers;
  /** Request body decoded as UTF-8; empty for body-less requests. */
  body: string;
}

export type S3Handler = (request: RecordedS3Request) => Response | Promise<Response>;

export interface FakeS3Endpoint {
  /** Requests captured since the last reset, in order. */
  readonly requests: RecordedS3Request[];
  /** Drop-in replacement for `typeof fetch`. */
  readonly fetch: typeof fetch;
  /** Clears captured requests and installs the response handler. */
  reset(handler?: S3Handler): void;
  /** Captured requests for one HTTP method. */
  calls(method: string): RecordedS3Request[];
  /** Most recently captured request. */
  last(): RecordedS3Request;
}

async function readBody(body: unknown): Promise<string> {
  if (body === undefined || body === null) return '';
  if (typeof body === 'string') return body;
  if (body instanceof Uint8Array) return Buffer.from(body).toString('utf8');
  if (body instanceof ArrayBuffer) return Buffer.from(body).toString('utf8');
  if (typeof (body as ReadableStream).getReader === 'function') {
    const reader = (body as ReadableStream<Uint8Array>).getReader();
    const chunks: Buffer[] = [];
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

export function createFakeS3Endpoint(): FakeS3Endpoint {
  let requests: RecordedS3Request[] = [];
  let handler: S3Handler | undefined;

  const fakeFetch = async (input: RequestInfo | URL, init: RequestInit = {}): Promise<Response> => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const request: RecordedS3Request = {
      method: (init.method ?? 'GET').toUpperCase(),
      url,
      headers: new Headers(init.headers),
      body: await readBody(init.body),
    };
    requests.push(request);
    if (!handler) throw new Error(`unexpected S3 request: ${request.method} ${url}`);
    return handler(request);
  };

  return {
    get requests() {
      return requests;
    },
    fetch: fakeFetch as typeof fetch,
    reset(next) {
      requests = [];
      handler = next;
    },
    calls(method) {
      return requests.filter((request) => request.method === method);
    },
    last() {
      const request = requests.at(-1);
      if (!request) throw new Error('no S3 request was recorded');
      return request;
    },
  };
}

/** Builds an XML response with the S3 content type. */
export function s3Xml(body: string, status = 200): Response {
  return new Response(body, { status, headers: { 'content-type': 'application/xml' } });
}
