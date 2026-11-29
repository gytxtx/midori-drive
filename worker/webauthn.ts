import { type Account, ADMIN_ACCOUNT_ID } from './accounts';
import { b64uToBytes, bytesToB64u } from '../shared/base64url';
import { randomBytes, sha256, signJson, timingSafeEqual, verifyJson } from './crypto';
import { getCookie, HttpError, requestOrigin, serializeCookie } from './http';
import type { Env } from './types';

const encoder = new TextEncoder();
const CHALLENGE_COOKIE = 'md_chal';
const LEGACY_INDEX_KEY = 'passkeys:index';
const INDEX_KEY = (accountId: string) => `passkeys:index:${accountId}`;

function passkeyState(env: Env) {
  // The offline WebAuthn self-test has no Durable Object binding.
  return (env as Partial<Env>).DRIVE_STATE?.getByName('owner');
}

async function rememberChallenge(env: Env, challenge: string, typ: 'reg' | 'auth', origin: string, expires: number) {
  const state = passkeyState(env);
  if (state) await state.saveChallenge(challenge, typ, origin, expires * 1000);
}

async function consumeChallenge(env: Env, challenge: string, typ: 'reg' | 'auth', origin: string) {
  const state = passkeyState(env);
  if (!state) return true;
  return state.consumeChallenge(challenge, typ, origin);
}

export interface StoredCredential {
  id: string;
  accountId: string;
  jwk: { kty: string; crv?: string; x?: string; y?: string; n?: string; e?: string };
  alg: number;
  signCount: number;
  createdAt: string;
  label: string;
}

interface ChallengePayload {
  typ: 'reg' | 'auth';
  ch: string;
  exp: number;
  origin: string;
  accountId?: string;
}

type Cbor = number | boolean | null | string | Uint8Array | Cbor[] | { [key: string]: Cbor };

function decodeCbor(input: Uint8Array, start = 0): { value: Cbor; offset: number } {
  let offset = start;
  const readLength = (): number => {
    const info = input[offset - 1] & 0x1f;
    if (info < 24) return info;
    if (info === 24) {
      ensure(1);
      return input[offset++];
    }
    if (info === 25) {
      ensure(2);
      const value = (input[offset] << 8) | input[offset + 1];
      offset += 2;
      return value;
    }
    if (info === 26) {
      ensure(4);
      const value = ((input[offset] << 24) | (input[offset + 1] << 16) | (input[offset + 2] << 8) | input[offset + 3]) >>> 0;
      offset += 4;
      return value;
    }
    throw new HttpError(400, 'BAD_CBOR');
  };
  const ensure = (count: number) => {
    if (offset + count > input.length) throw new HttpError(400, 'BAD_CBOR');
  };

  ensure(1);
  const first = input[offset++];
  const major = first >> 5;
  const info = first & 0x1f;

  if (major === 7) {
    if (info === 20) return { value: false, offset };
    if (info === 21) return { value: true, offset };
    if (info === 22) return { value: null, offset };
    throw new HttpError(400, 'BAD_CBOR');
  }

  if (major === 6) {
    const inner = decodeCbor(input, offset);
    return inner;
  }

  const length = readLength();

  if (major === 0) return { value: length, offset };
  if (major === 1) return { value: -1 - length, offset };

  if (major === 2) {
    ensure(length);
    const value = input.slice(offset, offset + length);
    return { value, offset: offset + length };
  }
  if (major === 3) {
    ensure(length);
    const value = new TextDecoder().decode(input.slice(offset, offset + length));
    return { value, offset: offset + length };
  }
  if (major === 4) {
    const value: Cbor[] = [];
    for (let i = 0; i < length; i += 1) {
      const item = decodeCbor(input, offset);
      value.push(item.value);
      offset = item.offset;
    }
    return { value, offset };
  }
  if (major === 5) {
    const value: { [key: string]: Cbor } = {};
    for (let i = 0; i < length; i += 1) {
      const key = decodeCbor(input, offset);
      offset = key.offset;
      const item = decodeCbor(input, offset);
      offset = item.offset;
      value[String(key.value)] = item.value;
    }
    return { value, offset };
  }
  throw new HttpError(400, 'BAD_CBOR');
}

function coseToJwk(cose: { [key: string]: Cbor }): { jwk: StoredCredential['jwk']; alg: number } {
  const kty = Number(cose['1']);
  const declaredAlg = cose['3'] === undefined ? NaN : Number(cose['3']);

  if (kty === 2) {
    if (Number(cose['-1']) !== 1) throw new HttpError(400, 'UNSUPPORTED_KEY');
    const x = cose['-2'];
    const y = cose['-3'];
    if (!(x instanceof Uint8Array) || !(y instanceof Uint8Array)) throw new HttpError(400, 'UNSUPPORTED_KEY');
    return {
      jwk: { kty: 'EC', crv: 'P-256', x: bytesToB64u(x), y: bytesToB64u(y) },
      alg: Number.isFinite(declaredAlg) ? declaredAlg : -7,
    };
  }
  if (kty === 3) {
    const n = cose['-1'];
    const e = cose['-2'];
    if (!(n instanceof Uint8Array) || !(e instanceof Uint8Array)) throw new HttpError(400, 'UNSUPPORTED_KEY');
    return {
      jwk: { kty: 'RSA', n: bytesToB64u(n), e: bytesToB64u(e) },
      alg: Number.isFinite(declaredAlg) ? declaredAlg : -257,
    };
  }
  if (kty === 1) {
    if (Number(cose['-1']) !== 6) throw new HttpError(400, 'UNSUPPORTED_KEY');
    const x = cose['-2'];
    if (!(x instanceof Uint8Array)) throw new HttpError(400, 'UNSUPPORTED_KEY');
    return {
      jwk: { kty: 'OKP', crv: 'Ed25519', x: bytesToB64u(x) },
      alg: Number.isFinite(declaredAlg) ? declaredAlg : -8,
    };
  }
  throw new HttpError(400, 'UNSUPPORTED_KEY');
}

function importParams(alg: number): Record<string, unknown> {
  if (alg === -7) return { name: 'ECDSA', namedCurve: 'P-256' };
  if (alg === -257) return { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' };
  if (alg === -8) return { name: 'Ed25519' };
  throw new HttpError(400, 'UNSUPPORTED_ALG');
}

function verifyParams(alg: number): Record<string, unknown> {
  if (alg === -7) return { name: 'ECDSA', hash: 'SHA-256' };
  if (alg === -257) return { name: 'RSASSA-PKCS1-v1_5' };
  if (alg === -8) return { name: 'Ed25519' };
  throw new HttpError(400, 'UNSUPPORTED_ALG');
}

function es256SignatureToRaw(der: Uint8Array): Uint8Array {
  // WebAuthn sends a DER sequence of two integers. Web Crypto expects 32-byte r and s.
  const scalarLength = 32;
  if (der.length < 8 || der.length > 72 || der[0] !== 0x30 || der[1] !== der.length - 2) {
    throw new HttpError(401, 'BAD_SIGNATURE');
  }

  const raw = new Uint8Array(2 * scalarLength);
  let offset = 2;
  for (const rawOffset of [0, scalarLength]) {
    const length = der[offset + 1];
    const start = offset + 2;
    const end = start + length;
    if (der[offset] !== 0x02 || length < 1 || length > scalarLength + 1 || end > der.length) {
      throw new HttpError(401, 'BAD_SIGNATURE');
    }

    const hasSignPadding = der[start] === 0;
    if ((der[start] & 0x80) !== 0 || (hasSignPadding && (length === 1 || (der[start + 1] & 0x80) === 0))) {
      throw new HttpError(401, 'BAD_SIGNATURE');
    }

    const magnitudeStart = hasSignPadding ? start + 1 : start;
    const magnitudeLength = end - magnitudeStart;
    if (magnitudeLength > scalarLength) throw new HttpError(401, 'BAD_SIGNATURE');
    raw.set(der.subarray(magnitudeStart, end), rawOffset + scalarLength - magnitudeLength);
    offset = end;
  }
  if (offset !== der.length) throw new HttpError(401, 'BAD_SIGNATURE');
  return raw;
}

function parseClientData(encoded: string, expectedType: string, expectedChallenge: string, expectedOrigin: string): void {
  let data: { type?: string; challenge?: string; origin?: string };
  try {
    data = JSON.parse(new TextDecoder().decode(b64uToBytes(encoded)));
  } catch {
    throw new HttpError(400, 'BAD_CLIENT_DATA');
  }
  if (data.type !== expectedType) throw new HttpError(400, 'BAD_CLIENT_DATA');
  if (data.challenge !== expectedChallenge) throw new HttpError(400, 'BAD_CHALLENGE');
  if (data.origin !== expectedOrigin) throw new HttpError(400, 'BAD_ORIGIN');
}

function decodeAuthData(authData: Uint8Array) {
  if (authData.length < 37) throw new HttpError(400, 'BAD_AUTH_DATA');
  const rpIdHash = authData.slice(0, 32);
  const flags = authData[32];
  const signCount = new DataView(authData.buffer, authData.byteOffset + 33, 4).getUint32(0);
  return { rpIdHash, flags, signCount };
}

async function readIndex(env: Env, accountId: string): Promise<string[]> {
  const ids = (await env.AUTH.get(INDEX_KEY(accountId), 'json')) as string[] | null;
  if (Array.isArray(ids)) return ids;
  if (accountId !== ADMIN_ACCOUNT_ID) return [];
  // One-time migration from the single-account global index.
  const legacy = (await env.AUTH.get(LEGACY_INDEX_KEY, 'json')) as string[] | null;
  if (!Array.isArray(legacy) || legacy.length === 0) return [];
  const migrated: string[] = [];
  for (const id of legacy) {
    const stored = (await env.AUTH.get(`passkey:${id}`, 'json')) as StoredCredential | null;
    if (!stored) continue;
    const credential = { ...stored, accountId: stored.accountId ?? ADMIN_ACCOUNT_ID };
    await env.AUTH.put(`passkey:${id}`, JSON.stringify(credential));
    migrated.push(id);
  }
  await env.AUTH.put(INDEX_KEY(accountId), JSON.stringify(migrated));
  await env.AUTH.delete(LEGACY_INDEX_KEY);
  return migrated;
}

export async function listCredentials(env: Env, accountId: string): Promise<StoredCredential[]> {
  const state = passkeyState(env);
  if (state) return state.listPasskeys(accountId);
  const ids = await readIndex(env, accountId);
  if (ids.length === 0) return [];
  const credentials = await Promise.all(ids.map((id) => env.AUTH.get(`passkey:${id}`, 'json')));
  return credentials.filter((value): value is StoredCredential => Boolean(value) && (value as StoredCredential).accountId === accountId);
}

function normalizeCredentialId(value: string): string | null {
  try {
    const bytes = b64uToBytes(value);
    return bytes.length > 0 ? bytesToB64u(bytes) : null;
  } catch {
    return null;
  }
}

async function saveCredential(env: Env, credential: StoredCredential): Promise<void> {
  const state = passkeyState(env);
  if (state) {
    if (!(await state.savePasskey(credential))) {
      throw new HttpError(409, 'CREDENTIAL_ID_TAKEN', '该通行密钥已注册，请重试或更换验证器。');
    }
    return;
  }
  // Credential ids are chosen by the client (attestation is `none`), so never
  // let one account overwrite a record already owned by another account.
  const existing = (await env.AUTH.get(`passkey:${credential.id}`, 'json')) as StoredCredential | null;
  if (existing) {
    throw new HttpError(409, 'CREDENTIAL_ID_TAKEN', '该通行密钥已注册，请重试或更换验证器。');
  }
  await env.AUTH.put(`passkey:${credential.id}`, JSON.stringify(credential));
  const ids = await readIndex(env, credential.accountId);
  if (!ids.includes(credential.id)) {
    ids.push(credential.id);
    await env.AUTH.put(INDEX_KEY(credential.accountId), JSON.stringify(ids));
  }
}

export async function deleteCredential(env: Env, accountId: string, id: string): Promise<boolean> {
  const state = passkeyState(env);
  if (state) return state.deletePasskey(accountId, id);
  const stored = (await env.AUTH.get(`passkey:${id}`, 'json')) as StoredCredential | null;
  if (!stored || stored.accountId !== accountId) return false;
  await env.AUTH.delete(`passkey:${id}`);
  const ids = await readIndex(env, accountId);
  await env.AUTH.put(INDEX_KEY(accountId), JSON.stringify(ids.filter((item) => item !== id)));
  return true;
}

export async function clearCredentials(env: Env, accountId: string): Promise<void> {
  const state = passkeyState(env);
  if (state) return state.clearPasskeys(accountId);
  const ids = await readIndex(env, accountId);
  await Promise.all(ids.map((id) => env.AUTH.delete(`passkey:${id}`)));
  await env.AUTH.put(INDEX_KEY(accountId), JSON.stringify([]));
}

export async function registrationOptions(
  req: Request,
  env: Env,
  account: Account,
  existing: StoredCredential[],
): Promise<{ options: Record<string, unknown>; cookie: string }> {
  const rpId = new URL(req.url).hostname;
  const challenge = bytesToB64u(randomBytes(32));
  const payload: ChallengePayload = {
    typ: 'reg',
    ch: challenge,
    exp: Math.floor(Date.now() / 1000) + 300,
    origin: requestOrigin(req),
    accountId: account.id,
  };
  const cookie = serializeCookie(CHALLENGE_COOKIE, await signJson(env.SESSION_SECRET, payload), {
    maxAge: 300,
  });
  await rememberChallenge(env, challenge, 'reg', payload.origin, payload.exp);
  return {
    options: {
      challenge,
      rp: { id: rpId, name: env.SITE_NAME },
      user: {
        id: bytesToB64u(encoder.encode(account.id)),
        name: account.username,
        displayName: account.displayName || account.username,
      },
      pubKeyCredParams: [
        { type: 'public-key', alg: -7 },
        { type: 'public-key', alg: -257 },
        { type: 'public-key', alg: -8 },
      ],
      timeout: 60000,
      attestation: 'none',
      authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' },
      excludeCredentials: existing.map((credential) => ({ type: 'public-key', id: credential.id })),
    },
    cookie,
  };
}

async function readChallenge(req: Request, env: Env, typ: 'reg' | 'auth'): Promise<ChallengePayload> {
  const raw = getCookie(req, CHALLENGE_COOKIE);
  const payload = await verifyJson<ChallengePayload>(env.SESSION_SECRET, raw);
  if (!payload || payload.typ !== typ) throw new HttpError(400, 'CHALLENGE_MISSING');
  if (payload.exp < Math.floor(Date.now() / 1000)) throw new HttpError(400, 'CHALLENGE_EXPIRED');
  if (payload.origin !== requestOrigin(req)) throw new HttpError(400, 'BAD_ORIGIN');
  if (!(await consumeChallenge(env, payload.ch, typ, payload.origin))) {
    throw new HttpError(401, 'CHALLENGE_REUSED', '通行密钥 challenge 已使用，请重试。');
  }
  return payload;
}

export function clearChallengeCookie(): string {
  return serializeCookie(CHALLENGE_COOKIE, '', { maxAge: 0 });
}

export async function verifyRegistration(
  req: Request,
  env: Env,
  account: Account,
  body: {
    id?: string;
    rawId?: string;
    label?: string;
    response?: { clientDataJSON?: string; attestationObject?: string };
  },
): Promise<StoredCredential> {
  const clientDataJSON = body.response?.clientDataJSON;
  const attestationObject = body.response?.attestationObject;
  if (!clientDataJSON || !attestationObject) throw new HttpError(400, 'BAD_CREDENTIAL');

  const challenge = await readChallenge(req, env, 'reg');
  if (challenge.accountId !== account.id) throw new HttpError(400, 'BAD_CHALLENGE');
  parseClientData(clientDataJSON, 'webauthn.create', challenge.ch, requestOrigin(req));

  const attestation = decodeCbor(b64uToBytes(attestationObject)).value;
  if (!attestation || typeof attestation !== 'object' || Array.isArray(attestation) || attestation instanceof Uint8Array) {
    throw new HttpError(400, 'BAD_ATTESTATION');
  }
  const att = attestation as { [key: string]: Cbor };
  if (att.fmt !== 'none') throw new HttpError(400, 'UNSUPPORTED_ATTESTATION');
  if (!(att.authData instanceof Uint8Array)) throw new HttpError(400, 'BAD_ATTESTATION');

  const authData = att.authData;
  const { rpIdHash, flags, signCount } = decodeAuthData(authData);
  const rpId = new URL(req.url).hostname;
  const expectedRpIdHash = await sha256(encoder.encode(rpId));
  if (!timingSafeEqual(rpIdHash, expectedRpIdHash)) throw new HttpError(400, 'BAD_RP_ID');
  if ((flags & 0x01) === 0) throw new HttpError(400, 'USER_NOT_PRESENT');
  if ((flags & 0x40) === 0) throw new HttpError(400, 'NO_ATTESTED_CREDENTIAL');

  let offset = 37;
  offset += 16; // AAGUID
  if (authData.length < offset + 2) throw new HttpError(400, 'BAD_AUTH_DATA');
  const credentialIdLength = (authData[offset] << 8) | authData[offset + 1];
  offset += 2;
  if (authData.length < offset + credentialIdLength) throw new HttpError(400, 'BAD_AUTH_DATA');
  const credentialId = authData.slice(offset, offset + credentialIdLength);
  offset += credentialIdLength;

  const cose = decodeCbor(authData, offset).value;
  if (!cose || typeof cose !== 'object' || Array.isArray(cose) || cose instanceof Uint8Array) {
    throw new HttpError(400, 'BAD_CREDENTIAL_KEY');
  }
  const { jwk, alg } = coseToJwk(cose as { [key: string]: Cbor });
  const id = bytesToB64u(credentialId);
  const submittedId = typeof body.id === 'string' ? body.id.trim() : '';
  if (!submittedId || normalizeCredentialId(submittedId) !== id) {
    throw new HttpError(400, 'BAD_CREDENTIAL_ID', '通行密钥 ID 与认证数据不一致。');
  }

  const credential: StoredCredential = {
    id,
    accountId: account.id,
    jwk,
    alg,
    signCount,
    createdAt: new Date().toISOString(),
    label: (body.label ?? '').slice(0, 40).trim() || '通行密钥',
  };
  await saveCredential(env, credential);
  return credential;
}

export async function authenticationOptions(
  req: Request,
  env: Env,
  accountId: string,
): Promise<{ options: Record<string, unknown>; cookie: string }> {
  const credentials = await listCredentials(env, accountId);
  if (credentials.length === 0) throw new HttpError(400, 'NO_PASSKEYS');
  const rpId = new URL(req.url).hostname;
  const challenge = bytesToB64u(randomBytes(32));
  const payload: ChallengePayload = {
    typ: 'auth',
    ch: challenge,
    exp: Math.floor(Date.now() / 1000) + 300,
    origin: requestOrigin(req),
    accountId,
  };
  const cookie = serializeCookie(CHALLENGE_COOKIE, await signJson(env.SESSION_SECRET, payload), {
    maxAge: 300,
  });
  await rememberChallenge(env, challenge, 'auth', payload.origin, payload.exp);
  return {
    options: {
      challenge,
      rpId,
      timeout: 60000,
      userVerification: 'preferred',
      allowCredentials: credentials.map((credential) => ({ type: 'public-key', id: credential.id })),
    },
    cookie,
  };
}

export async function verifyAuthentication(
  req: Request,
  env: Env,
  body: {
    id?: string;
    rawId?: string;
    response?: { clientDataJSON?: string; authenticatorData?: string; signature?: string };
  },
): Promise<StoredCredential> {
  const clientDataJSON = body.response?.clientDataJSON;
  const authenticatorDataEncoded = body.response?.authenticatorData;
  const signature = body.response?.signature;
  if (!clientDataJSON || !authenticatorDataEncoded || !signature || !body.id) {
    throw new HttpError(400, 'BAD_ASSERTION');
  }

  const id = normalizeCredentialId(body.id);
  const state = passkeyState(env);
  const stored = id
    ? state
      ? await state.getPasskey(id)
      : ((await env.AUTH.get(`passkey:${id}`, 'json')) as StoredCredential | null)
    : null;
  const credential = stored as StoredCredential | null;
  if (!credential) throw new HttpError(401, 'UNKNOWN_CREDENTIAL');

  const challenge = await readChallenge(req, env, 'auth');
  if (!challenge.accountId || credential.accountId !== challenge.accountId) {
    throw new HttpError(401, 'UNKNOWN_CREDENTIAL');
  }
  parseClientData(clientDataJSON, 'webauthn.get', challenge.ch, requestOrigin(req));

  const authData = b64uToBytes(authenticatorDataEncoded);
  const { rpIdHash, flags, signCount } = decodeAuthData(authData);
  const rpId = new URL(req.url).hostname;
  const expectedRpIdHash = await sha256(encoder.encode(rpId));
  if (!timingSafeEqual(rpIdHash, expectedRpIdHash)) throw new HttpError(400, 'BAD_RP_ID');
  if ((flags & 0x01) === 0) throw new HttpError(400, 'USER_NOT_PRESENT');

  const clientHash = await sha256(b64uToBytes(clientDataJSON));
  const signed = new Uint8Array(authData.length + clientHash.length);
  signed.set(authData, 0);
  signed.set(clientHash, authData.length);

  const signatureBytes = b64uToBytes(signature);
  const verificationSignature = credential.alg === -7 ? es256SignatureToRaw(signatureBytes) : signatureBytes;
  const key = await crypto.subtle.importKey('jwk', credential.jwk as unknown as JsonWebKey, importParams(credential.alg) as never, false, [
    'verify',
  ]);
  const valid = await crypto.subtle.verify(
    verifyParams(credential.alg) as never,
    key,
    verificationSignature as unknown as BufferSource,
    signed as unknown as BufferSource,
  );
  if (!valid) throw new HttpError(401, 'BAD_SIGNATURE');

  if (credential.signCount > 0 && signCount > 0 && signCount <= credential.signCount) {
    throw new HttpError(401, 'STALE_COUNTER');
  }
  if (signCount > 0 && signCount !== credential.signCount) {
    credential.signCount = signCount;
    if (state) await state.updatePasskeyCounter(credential.id, credential.accountId, credential.jwk, signCount);
    else await env.AUTH.put(`passkey:${credential.id}`, JSON.stringify(credential));
  }
  return credential;
}
