import { errorResponse, json, withSecurityHeaders, HttpError, serializeCookie } from './http';
import { assertObjectName, decodePath, normalizeRel, parentRel } from './paths';
import {
  assertOrigin,
  createSession,
  getSession,
  requireSession,
  verifyPassword,
  SESSION_COOKIE,
  SESSION_TTL_SECONDS,
} from './auth';
import { signJson, verifyJson } from './crypto';
import { clientIp, enforceLimit } from './ratelimit';
import {
  abortMultipart,
  completeMultipart,
  deleteEntry,
  dirStats,
  listDir,
  makeFolder,
  objectExists,
  readText,
  serveFile,
  startMultipart,
  uploadPart,
} from './r2';
import {
  authenticationOptions,
  clearChallengeCookie,
  deleteCredential,
  listCredentials,
  registrationOptions,
  verifyAuthentication,
  verifyRegistration,
} from './webauthn';
import type { Env } from './types';

export { RateLimiter } from './limiter';

const PART_SIZE = 25 * 1024 * 1024;
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024 * 1024 * 1024;
const UPLOAD_TTL_SECONDS = 6 * 60 * 60;

const LIST_LIMIT = { limit: 60, windowMs: 60_000 };
const DOWNLOAD_LIMIT = { limit: 20, windowMs: 60_000 };
const RANGE_LIMIT = { limit: 120, windowMs: 60_000 };
const UPLOAD_LIMIT = { limit: 5, windowMs: 60_000 };
const LOGIN_LIMIT = { limit: 5, windowMs: 60_000 };

async function readJson<T>(req: Request): Promise<T> {
  const text = await req.text();
  if (text.length > 1_000_000) throw new HttpError(413, 'BODY_TOO_LARGE');
  try {
    return JSON.parse(text) as T;
  } catch {
    throw new HttpError(400, 'BAD_JSON');
  }
}

function requireMethod(req: Request, methods: string[]): void {
  if (!methods.includes(req.method)) throw new HttpError(405, 'METHOD_NOT_ALLOWED');
}

function relFromKey(env: Env, key: string): string {
  return key.startsWith(env.BUCKET_PREFIX) ? key.slice(env.BUCKET_PREFIX.length) : key;
}

type UploadToken = { typ: 'upload'; k: string; u: string; exp: number };

async function handle(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
  const url = new URL(request.url);
  const pathname = url.pathname;
  const ip = clientIp(request);

  if (pathname === '/api/config') {
    requireMethod(request, ['GET']);
    return json({ siteName: env.SITE_NAME, maxUploadBytes: MAX_UPLOAD_BYTES, partSize: PART_SIZE });
  }

  if (pathname === '/api/list') {
    requireMethod(request, ['GET']);
    await enforceLimit(env, { binding: env.RL_LIST, key: `list:${ip}`, ...LIST_LIMIT });
    const rel = normalizeRel(url.searchParams.get('path') ?? '');
    const cursor = url.searchParams.get('cursor');
    const result = await listDir(env, rel, cursor);
    return json({ path: rel, entries: result.entries, cursor: result.cursor });
  }

  if (pathname === '/api/size') {
    requireMethod(request, ['GET']);
    await enforceLimit(env, { binding: env.RL_LIST, key: `size:${ip}`, ...LIST_LIMIT });
    const rel = normalizeRel(url.searchParams.get('path') ?? '');
    const cacheKey = new Request(`https://midori.internal/size/v2?p=${encodeURIComponent(rel)}`, { method: 'GET' });
    const cached = await caches.default.match(cacheKey);
    if (cached) return cached;
    const stats = await dirStats(env, rel);
    const response = new Response(JSON.stringify(stats), {
      headers: {
        'content-type': 'application/json; charset=utf-8',
        'cache-control': 'public, max-age=600',
      },
    });
    ctx.waitUntil(caches.default.put(cacheKey, response.clone()));
    return response;
  }

  if (pathname === '/api/readme') {
    requireMethod(request, ['GET']);
    await enforceLimit(env, { binding: env.RL_LIST, key: `list:${ip}`, ...LIST_LIMIT });
    const rel = normalizeRel(url.searchParams.get('path') ?? '');
    const key = rel ? `${rel}/README.md` : 'README.md';
    const content = await readText(env, key, 64 * 1024);
    if (content === null) throw new HttpError(404, 'README_NOT_FOUND');
    return json({ path: key, content });
  }

  if (pathname.startsWith('/file/')) {
    requireMethod(request, ['GET', 'HEAD']);
    const hasRange = request.headers.has('range');
    await enforceLimit(env, {
      binding: hasRange ? env.RL_RANGE : env.RL_DOWNLOAD,
      key: `${hasRange ? 'range' : 'dl'}:${ip}`,
      ...(hasRange ? RANGE_LIMIT : DOWNLOAD_LIMIT),
    });
    const rel = decodePath(pathname.slice('/file/'.length));
    return serveFile(request, env, rel);
  }

  if (pathname === '/api/admin/login') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    await enforceLimit(env, { binding: env.RL_LOGIN, key: `login:${ip}`, ...LOGIN_LIMIT });
    const body = await readJson<{ username?: string; password?: string }>(request);
    const username = String(body.username ?? '');
    const password = String(body.password ?? '');
    const passwordOk = await verifyPassword(env, password || 'invalid-password');
    if (!passwordOk || username !== env.ADMIN_USERNAME) {
      throw new HttpError(401, 'INVALID_CREDENTIALS', '用户名或密码不正确');
    }
    const token = await createSession(env, username);
    return json(
      { ok: true, username },
      { headers: { 'set-cookie': serializeCookie(SESSION_COOKIE, token, { maxAge: SESSION_TTL_SECONDS }) } },
    );
  }

  if (pathname === '/api/admin/logout') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    return json({ ok: true }, { headers: { 'set-cookie': serializeCookie(SESSION_COOKIE, '', { maxAge: 0 }) } });
  }

  if (pathname === '/api/admin/session') {
    requireMethod(request, ['GET']);
    const session = await getSession(request, env);
    const credentials = await listCredentials(env);
    if (!session) return json({ authenticated: false, passkeyCount: credentials.length });
    return json({
      authenticated: true,
      username: session.sub,
      passkeys: credentials.map((item) => ({ id: item.id, label: item.label, createdAt: item.createdAt })),
    });
  }

  if (pathname === '/api/admin/passkey/register/options') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    await requireSession(request, env);
    await enforceLimit(env, { binding: env.RL_LOGIN, key: `pk:${ip}`, ...LOGIN_LIMIT });
    const existing = await listCredentials(env);
    const { options, cookie } = await registrationOptions(request, env, existing);
    return json({ options }, { headers: { 'set-cookie': cookie } });
  }

  if (pathname === '/api/admin/passkey/register/verify') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    await requireSession(request, env);
    const body = await readJson<Parameters<typeof verifyRegistration>[2]>(request);
    const credential = await verifyRegistration(request, env, body);
    return json(
      { ok: true, id: credential.id, label: credential.label },
      { headers: { 'set-cookie': clearChallengeCookie() } },
    );
  }

  if (pathname === '/api/admin/passkey/login/options') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    await enforceLimit(env, { binding: env.RL_LOGIN, key: `login:${ip}`, ...LOGIN_LIMIT });
    const credentials = await listCredentials(env);
    const { options, cookie } = await authenticationOptions(request, env, credentials);
    return json({ options }, { headers: { 'set-cookie': cookie } });
  }

  if (pathname === '/api/admin/passkey/login/verify') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    await enforceLimit(env, { binding: env.RL_LOGIN, key: `login:${ip}`, ...LOGIN_LIMIT });
    const body = await readJson<Parameters<typeof verifyAuthentication>[2]>(request);
    const credential = await verifyAuthentication(request, env, body);
    const token = await createSession(env, env.ADMIN_USERNAME);
    return json(
      { ok: true, username: env.ADMIN_USERNAME, label: credential.label },
      {
        headers: {
          'set-cookie': serializeCookie(SESSION_COOKIE, token, { maxAge: SESSION_TTL_SECONDS }),
        },
      },
    );
  }

  if (pathname.startsWith('/api/admin/passkey/')) {
    requireMethod(request, ['DELETE']);
    assertOrigin(request, env);
    await requireSession(request, env);
    const id = decodePath(pathname.slice('/api/admin/passkey/'.length));
    if (!id) throw new HttpError(400, 'BAD_REQUEST');
    await deleteCredential(env, id);
    return json({ ok: true });
  }

  if (pathname === '/api/upload/init') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    await requireSession(request, env);
    await enforceLimit(env, { binding: env.RL_UPLOAD, key: `up:${ip}`, ...UPLOAD_LIMIT });
    const body = await readJson<{ path?: string; name?: string; size?: number; contentType?: string; overwrite?: boolean }>(request);
    const dir = normalizeRel(body.path ?? '');
    const name = assertObjectName(String(body.name ?? ''));
    const size = Number(body.size ?? 0);
    if (!Number.isFinite(size) || size <= 0 || size > MAX_UPLOAD_BYTES) throw new HttpError(400, 'BAD_SIZE');
    const rel = dir ? `${dir}/${name}` : name;
    if (!body.overwrite && (await objectExists(env, rel))) throw new HttpError(409, 'ALREADY_EXISTS');
    const { key, uploadId } = await startMultipart(env, rel, String(body.contentType ?? ''));
    const token = await signJson(env.SESSION_SECRET, {
      typ: 'upload',
      k: key,
      u: uploadId,
      exp: Math.floor(Date.now() / 1000) + UPLOAD_TTL_SECONDS,
    } satisfies UploadToken);
    return json({ path: rel, uploadId, token, partSize: PART_SIZE });
  }

  if (pathname === '/api/upload/part') {
    requireMethod(request, ['PUT']);
    assertOrigin(request, env);
    await requireSession(request, env);
    const token = await verifyJson<UploadToken>(env.SESSION_SECRET, url.searchParams.get('token'));
    if (!token || token.typ !== 'upload' || token.exp < Math.floor(Date.now() / 1000)) {
      throw new HttpError(401, 'BAD_UPLOAD_TOKEN');
    }
    const partNumber = Number(url.searchParams.get('part'));
    if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10_000) {
      throw new HttpError(400, 'BAD_PART');
    }
    const declared = Number(request.headers.get('content-length') ?? '0');
    if (!declared || declared > PART_SIZE + 4096) throw new HttpError(413, 'PART_TOO_LARGE');
    const data = await request.arrayBuffer();
    if (data.byteLength === 0 || data.byteLength > PART_SIZE + 4096) throw new HttpError(413, 'PART_TOO_LARGE');
    const part = await uploadPart(env, token.k, token.u, partNumber, data);
    return json(part);
  }

  if (pathname === '/api/upload/complete') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    await requireSession(request, env);
    const token = await verifyJson<UploadToken>(env.SESSION_SECRET, url.searchParams.get('token'));
    if (!token || token.typ !== 'upload' || token.exp < Math.floor(Date.now() / 1000)) {
      throw new HttpError(401, 'BAD_UPLOAD_TOKEN');
    }
    const body = await readJson<{ parts?: Array<{ partNumber?: number; etag?: string }> }>(request);
    const parts = body.parts ?? [];
    if (!Array.isArray(parts) || parts.length === 0 || parts.length > 10_000) {
      throw new HttpError(400, 'BAD_PARTS');
    }
    const normalized = parts.map((part) => {
      const partNumber = Number(part.partNumber);
      const etag = String(part.etag ?? '');
      if (!Number.isInteger(partNumber) || partNumber < 1 || partNumber > 10_000 || !etag) {
        throw new HttpError(400, 'BAD_PARTS');
      }
      return { partNumber, etag };
    });
    await completeMultipart(env, token.k, token.u, normalized);
    return json({ ok: true, path: relFromKey(env, token.k) });
  }

  if (pathname === '/api/upload/abort') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    await requireSession(request, env);
    const token = await verifyJson<UploadToken>(env.SESSION_SECRET, url.searchParams.get('token'));
    if (!token || token.typ !== 'upload') throw new HttpError(401, 'BAD_UPLOAD_TOKEN');
    await abortMultipart(env, token.k, token.u);
    return json({ ok: true });
  }

  if (pathname === '/api/mkdir') {
    requireMethod(request, ['POST']);
    assertOrigin(request, env);
    await requireSession(request, env);
    const body = await readJson<{ path?: string; name?: string }>(request);
    const dir = normalizeRel(body.path ?? '');
    const name = assertObjectName(String(body.name ?? ''));
    const rel = dir ? `${dir}/${name}` : name;
    await makeFolder(env, rel);
    return json({ ok: true, path: rel });
  }

  if (pathname === '/api/file') {
    requireMethod(request, ['DELETE']);
    assertOrigin(request, env);
    await requireSession(request, env);
    const body = await readJson<{ path?: string; folder?: boolean }>(request);
    const rel = normalizeRel(body.path ?? '');
    if (!rel) throw new HttpError(400, 'BAD_PATH');
    await deleteEntry(env, rel, Boolean(body.folder));
    return json({ ok: true, path: rel, parent: parentRel(rel) });
  }

  if (pathname.startsWith('/api/')) {
    throw new HttpError(404, 'NOT_FOUND');
  }

  return env.ASSETS.fetch(request);
}

export default {
  async fetch(request: Request, env: Env, ctx: ExecutionContext): Promise<Response> {
    try {
      return withSecurityHeaders(await handle(request, env, ctx));
    } catch (error) {
      return withSecurityHeaders(errorResponse(error));
    }
  },
} satisfies ExportedHandler<Env>;
