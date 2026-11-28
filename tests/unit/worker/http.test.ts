import { describe, expect, it, vi } from 'vitest';
import {
  HttpError,
  SECURITY_HEADERS,
  errorResponse,
  getCookie,
  json,
  requestOrigin,
  serializeCookie,
  withSecurityHeaders,
} from '../../../worker/http';

describe('HttpError', () => {
  it('stores status, code, message and headers, with sensible defaults', () => {
    const error = new HttpError(409, 'ALREADY_EXISTS', 'exists', { 'x-extra': '1' });
    expect(error).toBeInstanceOf(Error);
    expect(error.status).toBe(409);
    expect(error.code).toBe('ALREADY_EXISTS');
    expect(error.message).toBe('exists');
    expect(error.extraHeaders).toEqual({ 'x-extra': '1' });

    const bare = new HttpError(400, 'BAD_REQUEST');
    expect(bare.message).toBe('BAD_REQUEST');
    expect(bare.extraHeaders).toEqual({});
  });
});

describe('json', () => {
  it('serializes data with JSON security headers', async () => {
    const response = json({ ok: true });
    expect(response.status).toBe(200);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ ok: true });
  });

  it('honours status and extra headers while forcing content type', async () => {
    const response = json(
      { error: 'NOPE' },
      { status: 418, headers: { 'content-type': 'text/plain', 'x-test': 'yes' } },
    );
    expect(response.status).toBe(418);
    expect(response.headers.get('content-type')).toBe('application/json; charset=utf-8');
    expect(response.headers.get('x-test')).toBe('yes');
  });
});

describe('withSecurityHeaders', () => {
  it('adds every configured header and a strict CSP', () => {
    const response = withSecurityHeaders(new Response('ok'));
    for (const [name, value] of Object.entries(SECURITY_HEADERS)) {
      expect(response.headers.get(name)).toBe(value);
    }
    expect(SECURITY_HEADERS['content-security-policy']).toContain("default-src 'self'");
    expect(SECURITY_HEADERS['content-security-policy']).toContain("script-src 'self'");
    expect(SECURITY_HEADERS['content-security-policy']).toContain("object-src 'none'");
  });

  it('preserves status, body and pre-existing header values', async () => {
    const response = withSecurityHeaders(
      new Response('body', { status: 202, headers: { 'x-frame-options': 'ALLOWALL' } }),
    );
    expect(response.status).toBe(202);
    expect(await response.text()).toBe('body');
    expect(response.headers.get('x-frame-options')).toBe('ALLOWALL');
  });
});

describe('requestOrigin', () => {
  it('returns the URL origin', () => {
    expect(requestOrigin(new Request('https://drive.example.com/api/session?x=1'))).toBe(
      'https://drive.example.com',
    );
    expect(requestOrigin(new Request('http://localhost:8787/'))).toBe('http://localhost:8787');
  });
});

describe('getCookie', () => {
  const request = (cookie?: string) =>
    new Request('https://example.com/', cookie === undefined ? undefined : { headers: { cookie } });

  it('reads a cookie from a multi-cookie header', () => {
    expect(getCookie(request('a=1; session=abc123; b=2'), 'session')).toBe('abc123');
  });

  it('decodes percent encoded values and trims whitespace', () => {
    expect(getCookie(request('session=%E5%BC%A0%E4%B8%89'), 'session')).toBe('张三');
    expect(getCookie(request('session =  spaced  '), 'session')).toBe('spaced');
  });

  it('returns null for missing names, malformed pairs and name prefixes', () => {
    expect(getCookie(request(), 'session')).toBeNull();
    expect(getCookie(request('other=1'), 'session')).toBeNull();
    expect(getCookie(request('novalue; session=ok'), 'session')).toBe('ok');
    expect(getCookie(request('session=%E0%A4%A'), 'session')).toBeNull();
    expect(getCookie(request('session_extra=1'), 'session')).toBeNull();
  });
});

describe('serializeCookie', () => {
  it('emits secure HttpOnly defaults', () => {
    expect(serializeCookie('session', 'abc')).toBe(
      'session=abc; Path=/; HttpOnly; Secure; SameSite=Lax',
    );
  });

  it('encodes the value, applies overrides and allows a zero max age', () => {
    expect(serializeCookie('session', 'a b;c', { maxAge: 60, path: '/api', sameSite: 'Strict' })).toBe(
      'session=a%20b%3Bc; Path=/api; HttpOnly; Secure; SameSite=Strict; Max-Age=60',
    );
    expect(serializeCookie('session', '', { maxAge: 0 })).toContain('Max-Age=0');
  });
});

describe('errorResponse', () => {
  it('serializes HttpError details and extra headers', async () => {
    const response = errorResponse(
      new HttpError(416, 'RANGE_NOT_SATISFIABLE', 'bad range', { 'content-range': 'bytes */10' }),
    );
    expect(response.status).toBe(416);
    expect(response.headers.get('content-range')).toBe('bytes */10');
    expect(await response.json()).toEqual({ error: 'RANGE_NOT_SATISFIABLE', message: 'bad range' });
  });

  it('hides unknown errors behind a 500', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const response = errorResponse(new Error('secret internals'));
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: 'INTERNAL_ERROR' });
      expect(spy).toHaveBeenCalled();
    } finally {
      spy.mockRestore();
    }
  });

  it('handles non-Error throwables without leaking them', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      const response = errorResponse('boom');
      expect(response.status).toBe(500);
      expect(await response.json()).toEqual({ error: 'INTERNAL_ERROR' });
    } finally {
      spy.mockRestore();
    }
  });
});
