import { createPrivateKey, sign } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import type { Account } from '../../../worker/accounts';
import type { Env } from '../../../worker/types';
import { listCredentials, verifyAuthentication, verifyRegistration } from '../../../worker/webauthn';

/**
 * Offline WebAuthn coverage: synthetic P-256 authenticator plus an in-memory
 * KV mock. The Worker bundle is imported directly, so no `.tmp/` build step is
 * needed.
 */

const SECRET = 'self-test-secret';
const ORIGIN = 'https://pan.saibamidori.com';
const RP_ID = 'pan.saibamidori.com';
const encoder = new TextEncoder();

const account: Account = {
  id: 'owner',
  username: 'admin',
  displayName: '管理员',
  role: 'administrator',
  status: 'active',
  mustChangePassword: false,
  quotaBytes: null,
};

function b64u(bytes: Uint8Array): string {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64uDecode(text: string): Uint8Array {
  const normalized = text.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  return Uint8Array.from(atob(normalized + pad), (char) => char.charCodeAt(0));
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function head(major: number, length: number): Uint8Array {
  if (length < 24) return Uint8Array.of((major << 5) | length);
  if (length < 256) return Uint8Array.of((major << 5) | 24, length);
  if (length < 65536) return Uint8Array.of((major << 5) | 25, length >> 8, length & 255);
  return Uint8Array.of((major << 5) | 26, (length >>> 24) & 255, (length >>> 16) & 255, (length >>> 8) & 255, length & 255);
}

function cbor(value: unknown): Uint8Array {
  if (typeof value === 'number') {
    if (!Number.isInteger(value)) throw new Error('non-integer');
    return value >= 0 ? head(0, value) : head(1, -1 - value);
  }
  if (typeof value === 'string') {
    const bytes = encoder.encode(value);
    return concat(head(3, bytes.length), bytes);
  }
  if (value instanceof Uint8Array) return concat(head(2, value.length), value);
  if (Array.isArray(value)) return concat(head(4, value.length), ...value.map(cbor));
  if (value instanceof Map) {
    const pairs = [...value.entries()].flatMap(([key, item]) => [cbor(key), cbor(item)]);
    return concat(head(5, value.size), ...pairs);
  }
  if (value === null) return Uint8Array.of(0xf6);
  throw new Error(`unsupported cbor value: ${typeof value}`);
}

function u16(value: number): Uint8Array {
  return Uint8Array.of((value >> 8) & 255, value & 255);
}

function u32(value: number): Uint8Array {
  return Uint8Array.of((value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255);
}

async function sha256(bytes: Uint8Array): Promise<Uint8Array> {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

async function hmac(secret: string, data: string): Promise<Uint8Array> {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(data)));
}

async function challengeCookie(type: 'reg' | 'auth', challenge: string, accountId = account.id): Promise<string> {
  const payload = b64u(
    encoder.encode(
      JSON.stringify({
        typ: type,
        ch: challenge,
        exp: Math.floor(Date.now() / 1000) + 300,
        origin: ORIGIN,
        accountId,
      }),
    ),
  );
  const signature = b64u(await hmac(SECRET, payload));
  return `md_chal=${payload}.${signature}`;
}

function makeRequest(cookie: string): Request {
  return new Request(`${ORIGIN}/api/v1/auth/passkeys/verifications`, { method: 'POST', headers: { cookie } });
}

interface MockKv {
  store: Map<string, string>;
  get(key: string, type?: 'text' | 'json'): Promise<unknown>;
  put(key: string, value: string): Promise<void>;
  delete(key: string): Promise<void>;
}

function createEnv(): { env: Env; kv: MockKv } {
  const store = new Map<string, string>();
  const kv: MockKv = {
    store,
    async get(key, type) {
      const value = store.get(key);
      if (value === undefined) return null;
      return type === 'json' ? JSON.parse(value) : value;
    },
    async put(key, value) {
      store.set(key, value);
    },
    async delete(key) {
      store.delete(key);
    },
  };
  return { env: { AUTH: kv, SESSION_SECRET: SECRET, SITE_NAME: '小绿网盘' } as unknown as Env, kv };
}

interface RegisterOptions {
  label?: string;
  /** `null` omits the id field to exercise the required-id check. */
  id?: string | null;
}

interface Authenticator {
  credentialId: Uint8Array;
  register(options?: RegisterOptions): Promise<{ id: string; alg: number; label: string }>;
  authenticate(signCount: number, changeSignature?: (signature: Uint8Array) => void): Promise<{ id: string; signCount: number }>;
}

async function createAuthenticator(env: Env): Promise<Authenticator> {
  const keyPair = (await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify'])) as CryptoKeyPair;
  const jwk = (await crypto.subtle.exportKey('jwk', keyPair.publicKey)) as unknown as { x?: string; y?: string };
  const privateJwk = (await crypto.subtle.exportKey('jwk', keyPair.privateKey)) as unknown as Record<string, string>;
  const signingKey = createPrivateKey({
    key: privateJwk,
    format: 'jwk',
  } as unknown as Parameters<typeof createPrivateKey>[0]);
  const rpIdHash = await sha256(encoder.encode(RP_ID));
  const credentialId = crypto.getRandomValues(new Uint8Array(16));

  async function register(options: RegisterOptions = {}) {
    const label = options.label ?? '自测密钥';
    const challenge = b64u(crypto.getRandomValues(new Uint8Array(32)));
    const clientDataJSON = encoder.encode(JSON.stringify({ type: 'webauthn.create', challenge, origin: ORIGIN, crossOrigin: false }));
    const coseKey = new Map<number, unknown>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, b64uDecode(jwk.x!)],
      [-3, b64uDecode(jwk.y!)],
    ]);
    const authData = concat(
      rpIdHash,
      Uint8Array.of(0x41), // UP + AT
      u32(0),
      new Uint8Array(16),
      u16(credentialId.length),
      credentialId,
      cbor(coseKey),
    );
    const attestationObject = cbor(
      new Map<string, unknown>([
        ['fmt', 'none'],
        ['attStmt', new Map()],
        ['authData', authData],
      ]),
    );

    return verifyRegistration(makeRequest(await challengeCookie('reg', challenge)), env, account, {
      ...(options.id === null ? {} : { id: options.id ?? b64u(credentialId) }),
      rawId: b64u(credentialId),
      label,
      response: {
        clientDataJSON: b64u(clientDataJSON),
        attestationObject: b64u(attestationObject),
      },
    });
  }

  async function authenticate(signCount: number, changeSignature?: (signature: Uint8Array) => void) {
    const challenge = b64u(crypto.getRandomValues(new Uint8Array(32)));
    const clientDataJSON = encoder.encode(JSON.stringify({ type: 'webauthn.get', challenge, origin: ORIGIN, crossOrigin: false }));
    const authData = concat(rpIdHash, Uint8Array.of(0x01), u32(signCount));
    const signed = concat(authData, await sha256(clientDataJSON));
    // WebAuthn authenticators return ES256 signatures in ASN.1 DER format.
    const signature = new Uint8Array(sign('sha256', signed, { key: signingKey, dsaEncoding: 'der' }));
    changeSignature?.(signature);

    return verifyAuthentication(makeRequest(await challengeCookie('auth', challenge)), env, {
      id: b64u(credentialId),
      rawId: b64u(credentialId),
      response: {
        clientDataJSON: b64u(clientDataJSON),
        authenticatorData: b64u(authData),
        signature: b64u(signature),
      },
    });
  }

  return { credentialId, register, authenticate };
}

describe('WebAuthn registration', () => {
  let env: Env;
  let authenticator: Authenticator;

  beforeAll(async () => {
    ({ env } = createEnv());
    authenticator = await createAuthenticator(env);
  });

  it('accepts a synthetic P-256 attestation and indexes the credential', async () => {
    const credential = await authenticator.register();
    expect(credential.id).toBe(b64u(authenticator.credentialId));
    expect(credential.alg).toBe(-7);
    expect(credential.label).toBe('自测密钥');

    const stored = await listCredentials(env, account.id);
    expect(stored.map(({ id }) => id)).toEqual([credential.id]);
    expect(stored[0]!.accountId).toBe(account.id);
  });

  it('rejects re-registering a credential id that already exists for the same account', async () => {
    await expect(authenticator.register()).rejects.toMatchObject({ status: 409, code: 'CREDENTIAL_ID_TAKEN' });
    expect((await listCredentials(env, account.id)).map(({ id }) => id)).toEqual([b64u(authenticator.credentialId)]);
  });

  it('requires body.id and rejects an id that differs from authData', async () => {
    await expect(authenticator.register({ id: null })).rejects.toMatchObject({ status: 400, code: 'BAD_CREDENTIAL_ID' });
    await expect(authenticator.register({ id: b64u(new Uint8Array(16)) })).rejects.toMatchObject({
      status: 400,
      code: 'BAD_CREDENTIAL_ID',
    });
  });

  it('rejects an attestation object that is not valid CBOR', async () => {
    const challenge = b64u(crypto.getRandomValues(new Uint8Array(32)));
    const clientDataJSON = encoder.encode(JSON.stringify({ type: 'webauthn.create', challenge, origin: ORIGIN, crossOrigin: false }));
    await expect(
      verifyRegistration(makeRequest(await challengeCookie('reg', challenge)), env, account, {
        response: {
          clientDataJSON: b64u(clientDataJSON),
          // 0x61 starts a CBOR text string but the payload is missing.
          attestationObject: b64u(Uint8Array.of(0x61)),
        },
      }),
    ).rejects.toMatchObject({ status: 400, code: 'BAD_CBOR' });
  });

  it('rejects a client data challenge that does not match the cookie', async () => {
    const challenge = b64u(crypto.getRandomValues(new Uint8Array(32)));
    const clientDataJSON = encoder.encode(JSON.stringify({ type: 'webauthn.create', challenge: 'other-challenge', origin: ORIGIN }));
    await expect(
      verifyRegistration(makeRequest(await challengeCookie('reg', challenge)), env, account, {
        response: { clientDataJSON: b64u(clientDataJSON), attestationObject: b64u(Uint8Array.of(0xa0)) },
      }),
    ).rejects.toMatchObject({ status: 400, code: 'BAD_CHALLENGE' });
  });
});

describe('WebAuthn registration conflicts', () => {
  it('refuses to overwrite a credential id owned by another account', async () => {
    const { env, kv } = createEnv();
    const authenticator = await createAuthenticator(env);
    const id = b64u(authenticator.credentialId);
    const foreign = {
      id,
      accountId: 'member',
      jwk: { kty: 'EC', crv: 'P-256', x: 'x', y: 'y' },
      alg: -7,
      signCount: 0,
      createdAt: new Date().toISOString(),
      label: '他人的密钥',
    };
    kv.store.set(`passkey:${id}`, JSON.stringify(foreign));

    await expect(authenticator.register()).rejects.toMatchObject({ status: 409, code: 'CREDENTIAL_ID_TAKEN' });
    expect(JSON.parse(kv.store.get(`passkey:${id}`)!)).toMatchObject({ accountId: 'member', label: '他人的密钥' });
    expect(await listCredentials(env, account.id)).toEqual([]);
  });

  it('normalizes padding when comparing the submitted credential id', async () => {
    const { env } = createEnv();
    const authenticator = await createAuthenticator(env);
    const id = b64u(authenticator.credentialId);
    const padded = id + '='.repeat((4 - (id.length % 4)) % 4);
    expect(padded).not.toBe(id);
    await expect(authenticator.register({ id: padded })).resolves.toMatchObject({ id });
  });
});

describe('WebAuthn assertions', () => {
  let env: Env;
  let authenticator: Authenticator;

  beforeAll(async () => {
    ({ env } = createEnv());
    authenticator = await createAuthenticator(env);
    await authenticator.register();
  });

  it('accepts a DER-encoded ES256 assertion and stores the counter', async () => {
    const assertion = await authenticator.authenticate(1);
    expect(assertion.id).toBe(b64u(authenticator.credentialId));
    const stored = await listCredentials(env, account.id);
    expect(stored.find(({ id }) => id === assertion.id)?.signCount).toBe(1);
  });

  it('rejects a tampered signature', async () => {
    await expect(
      authenticator.authenticate(2, (signature) => {
        signature[signature.length - 1]! ^= 0xff;
      }),
    ).rejects.toMatchObject({ status: 401, code: 'BAD_SIGNATURE' });
  });

  it('rejects a malformed DER signature', async () => {
    await expect(
      authenticator.authenticate(2, (signature) => {
        signature[1]! -= 1;
      }),
    ).rejects.toMatchObject({ status: 401, code: 'BAD_SIGNATURE' });
  });

  it('accepts an increased counter and rejects a reused one', async () => {
    await expect(authenticator.authenticate(2)).resolves.toMatchObject({ signCount: 2 });
    await expect(authenticator.authenticate(2)).rejects.toMatchObject({ status: 401, code: 'STALE_COUNTER' });
  });
});
