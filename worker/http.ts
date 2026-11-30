export class HttpError extends Error {
  status: number;
  code: string;
  extraHeaders: Record<string, string>;

  constructor(status: number, code: string, message?: string, extraHeaders?: Record<string, string>) {
    super(message ?? code);
    this.status = status;
    this.code = code;
    this.extraHeaders = extraHeaders ?? {};
  }
}

export function notADirectory(): HttpError {
  return new HttpError(409, 'NOT_A_DIRECTORY', '此路径是文件，无法作为目录打开。');
}

export function json<T>(data: T, init: ResponseInit = {}): Response {
  const headers = new Headers(init.headers);
  headers.set('content-type', 'application/json; charset=utf-8');
  headers.set('cache-control', 'no-store');
  return new Response(JSON.stringify(data), { ...init, headers });
}

export const SECURITY_HEADERS: Record<string, string> = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'strict-transport-security': 'max-age=31536000; includeSubDomains',
  'permissions-policy': 'camera=(), microphone=(), geolocation=(), payment=()',
  'content-security-policy': [
    "default-src 'self'",
    "img-src 'self' data: blob: https:",
    "media-src 'self' blob:",
    "style-src 'self' 'unsafe-inline'",
    "script-src 'self'",
    "connect-src 'self'",
    "font-src 'self' data:",
    "frame-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'self'",
    "frame-ancestors 'none'",
  ].join('; '),
};

export function withSecurityHeaders(res: Response): Response {
  const headers = new Headers(res.headers);
  for (const [key, value] of Object.entries(SECURITY_HEADERS)) {
    if (!headers.has(key)) headers.set(key, value);
  }
  return new Response(res.body, {
    status: res.status,
    statusText: res.statusText,
    headers,
  });
}

export function requestOrigin(req: Request): string {
  return new URL(req.url).origin;
}

export function getCookie(req: Request, name: string): string | null {
  const raw = req.headers.get('cookie');
  if (!raw) return null;
  for (const part of raw.split(';')) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    if (part.slice(0, idx).trim() !== name) continue;
    try {
      return decodeURIComponent(part.slice(idx + 1).trim());
    } catch {
      return null;
    }
  }
  return null;
}

export function serializeCookie(name: string, value: string, opts: { maxAge?: number; path?: string; sameSite?: string } = {}): string {
  const parts = [
    `${name}=${encodeURIComponent(value)}`,
    `Path=${opts.path ?? '/'}`,
    'HttpOnly',
    'Secure',
    `SameSite=${opts.sameSite ?? 'Lax'}`,
  ];
  if (opts.maxAge !== undefined) parts.push(`Max-Age=${opts.maxAge}`);
  return parts.join('; ');
}

/**
 * Durable Object RPC rebuilds thrown errors as plain `Error` objects: own
 * properties survive but the prototype does not, so `instanceof HttpError`
 * fails on the Worker side. Recognize the serialized shape as well, otherwise
 * a backend 503 collapses into the catch-all 500.
 */
function isHttpError(err: unknown): err is HttpError {
  if (err instanceof HttpError) return true;
  // The serialized error is a plain `Error` whose name may collapse to
  // "Error"; status/code/extraHeaders remain own properties. Requiring all
  // three avoids catching provider errors such as S3Error (status + code but
  // no extraHeaders) that should stay behind the generic 500.
  if (!(err instanceof Error)) return false;
  const shaped = err as { status?: unknown; code?: unknown; extraHeaders?: unknown };
  return (
    typeof shaped.status === 'number' &&
    shaped.status >= 400 &&
    shaped.status <= 599 &&
    typeof shaped.code === 'string' &&
    shaped.code.length > 0 &&
    typeof shaped.extraHeaders === 'object' &&
    shaped.extraHeaders !== null
  );
}

export function errorResponse(err: unknown): Response {
  if (isHttpError(err)) {
    return json({ error: err.code, message: err.message }, { status: err.status, headers: err.extraHeaders ?? {} });
  }
  console.error(err);
  return json({ error: 'INTERNAL_ERROR' }, { status: 500 });
}
