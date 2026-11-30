// Offline self-test for the WebAuthn server logic.
// Bundles worker/webauthn.ts with esbuild, then runs registration + assertion
// against a synthetic P-256 authenticator and an in-memory KV mock.
import assert from 'node:assert/strict';
import { createPrivateKey, sign } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

// `wrangler` owns the only esbuild copy in the dependency tree, so resolve it
// through wrangler instead of assuming a hoisted `node_modules/esbuild`.
const require = createRequire(import.meta.url);
const wranglerRequire = createRequire(require.resolve('wrangler/package.json'));
const { build } = wranglerRequire('esbuild');

mkdirSync(new URL('../.tmp/', import.meta.url), { recursive: true });
const bundle = await build({
  entryPoints: [fileURLToPath(new URL('../worker/webauthn.ts', import.meta.url))],
  bundle: true,
  format: 'esm',
  platform: 'neutral',
  write: false,
});
writeFileSync(new URL('../.tmp/webauthn.mjs', import.meta.url), bundle.outputFiles[0].text);

const { verifyRegistration, verifyAuthentication } = await import('../.tmp/webauthn.mjs');

const SECRET = 'self-test-secret';
const ORIGIN = 'https://pan.saibamidori.com';
const RP_ID = 'pan.saibamidori.com';

const encoder = new TextEncoder();
const store = new Map();
const kv = {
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
const env = { AUTH: kv, SESSION_SECRET: SECRET, SITE_NAME: '小绿网盘' };
const account = {
  id: 'owner',
  username: 'admin',
  displayName: '管理员',
  role: 'administrator',
  status: 'active',
  mustChangePassword: false,
};

function b64u(bytes) {
  let bin = '';
  for (const byte of bytes) bin += String.fromCharCode(byte);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function b64uDecode(text) {
  const normalized = text.replace(/-/g, '+').replace(/_/g, '/');
  const pad = normalized.length % 4 === 0 ? '' : '='.repeat(4 - (normalized.length % 4));
  const bin = atob(normalized + pad);
  return Uint8Array.from(bin, (char) => char.charCodeAt(0));
}

function concat(...parts) {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

function head(major, length) {
  if (length < 24) return Uint8Array.of((major << 5) | length);
  if (length < 256) return Uint8Array.of((major << 5) | 24, length);
  if (length < 65536) return Uint8Array.of((major << 5) | 25, length >> 8, length & 255);
  return Uint8Array.of((major << 5) | 26, (length >>> 24) & 255, (length >>> 16) & 255, (length >>> 8) & 255, length & 255);
}

function cbor(value) {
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

function u16(value) {
  return Uint8Array.of((value >> 8) & 255, value & 255);
}

function u32(value) {
  return Uint8Array.of((value >>> 24) & 255, (value >>> 16) & 255, (value >>> 8) & 255, value & 255);
}

async function sha256(bytes) {
  return new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
}

async function hmac(secret, data) {
  const key = await crypto.subtle.importKey('raw', encoder.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(data)));
}

async function challengeCookie(type, challenge) {
  const payload = b64u(
    encoder.encode(
      JSON.stringify({
        typ: type,
        ch: challenge,
        exp: Math.floor(Date.now() / 1000) + 300,
        origin: ORIGIN,
        accountId: account.id,
      }),
    ),
  );
  const sig = b64u(await hmac(SECRET, payload));
  return `md_chal=${payload}.${sig}`;
}

function makeRequest(cookie) {
  return new Request(`${ORIGIN}/api/v1/auth/passkeys/verifications`, { method: 'POST', headers: { cookie } });
}

const keyPair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
const jwk = await crypto.subtle.exportKey('jwk', keyPair.publicKey);
const signingKey = createPrivateKey({ key: await crypto.subtle.exportKey('jwk', keyPair.privateKey), format: 'jwk' });
const rpIdHash = await sha256(encoder.encode(RP_ID));

const credentialId = crypto.getRandomValues(new Uint8Array(16));

async function register() {
  const challenge = b64u(crypto.getRandomValues(new Uint8Array(32)));
  const clientData = { type: 'webauthn.create', challenge, origin: ORIGIN, crossOrigin: false };
  const clientDataJSON = encoder.encode(JSON.stringify(clientData));
  const coseKey = new Map([
    [1, 2],
    [3, -7],
    [-1, 1],
    [-2, b64uDecode(jwk.x)],
    [-3, b64uDecode(jwk.y)],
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
    new Map([
      ['fmt', 'none'],
      ['attStmt', new Map()],
      ['authData', authData],
    ]),
  );

  const credential = await verifyRegistration(makeRequest(await challengeCookie('reg', challenge)), env, account, {
    id: b64u(credentialId),
    rawId: b64u(credentialId),
    label: '自测密钥',
    response: {
      clientDataJSON: b64u(clientDataJSON),
      attestationObject: b64u(attestationObject),
    },
  });
  if (credential.id !== b64u(credentialId)) throw new Error('credential id mismatch');
  if (credential.alg !== -7) throw new Error('alg mismatch');
  return credential;
}

async function authenticate(signCount, changeSignature) {
  const challenge = b64u(crypto.getRandomValues(new Uint8Array(32)));
  const clientData = { type: 'webauthn.get', challenge, origin: ORIGIN, crossOrigin: false };
  const clientDataJSON = encoder.encode(JSON.stringify(clientData));
  const authData = concat(rpIdHash, Uint8Array.of(0x01), u32(signCount));
  const signed = concat(authData, await sha256(clientDataJSON));
  // WebAuthn authenticators return ES256 signatures in ASN.1 DER format.
  const signature = sign('sha256', signed, { key: signingKey, dsaEncoding: 'der' });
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

const credential = await register();
console.log('registration ok:', credential.label, 'alg', credential.alg);

const assertion = await authenticate(1);
assert.equal(assertion.id, credential.id);
console.log('DER assertion accepted');

await assert.rejects(
  authenticate(2, (signature) => {
    signature[signature.length - 1] ^= 0xff;
  }),
  { code: 'BAD_SIGNATURE' },
);
console.log('tampered signature rejected');

await assert.rejects(
  authenticate(2, (signature) => {
    signature[1] -= 1;
  }),
  { code: 'BAD_SIGNATURE' },
);
console.log('malformed DER rejected');

await authenticate(2);
await assert.rejects(authenticate(2), { code: 'STALE_COUNTER' });
console.log('stale counter rejected');
