import { b64uToBytes, bytesToB64u } from '../shared/base64url';
import { HttpError } from './http';

const encoder = new TextEncoder();
const KEY_INFO = 'midori-drive/backend-secrets/v1';
const KEY_SALT = 'midori-drive/backend-secrets';

async function aesKey(secret: string, usage: 'encrypt' | 'decrypt'): Promise<CryptoKey> {
  const material = await crypto.subtle.importKey('raw', encoder.encode(secret), 'HKDF', false, ['deriveKey']);
  return crypto.subtle.deriveKey(
    { name: 'HKDF', hash: 'SHA-256', salt: encoder.encode(KEY_SALT), info: encoder.encode(KEY_INFO) },
    material,
    { name: 'AES-GCM', length: 256 },
    false,
    [usage],
  );
}

/**
 * `backend_secrets.keyVersion` is always 1 today. It describes this envelope
 * format, not the `STORAGE_SECRET` value, so rotating the secret is *not*
 * transparent: every stored ciphertext stops decrypting and surfaces as
 * `503 BACKEND_SECRET_INVALID` until an administrator re-enters the
 * credentials for each S3 backend. There is deliberately no automatic
 * re-encryption path (it would need the old secret, which is the thing being
 * rotated out). Rotation steps: deploy the new secret, then re-save each S3
 * backend's credentials from the storage admin page.
 *
 * Returns `v1.<iv>.<ciphertext>`, AES-GCM with the backend id as additional data.
 */
export async function encryptBackendSecret(secret: string, backendId: string, value: unknown): Promise<string> {
  if (!secret) throw new HttpError(500, 'STORAGE_SECRET_MISSING', 'STORAGE_SECRET 未配置，无法保存存储凭证。');
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const key = await aesKey(secret, 'encrypt');
  const ciphertext = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv, additionalData: encoder.encode(backendId) },
    key,
    encoder.encode(JSON.stringify(value)),
  );
  return `v1.${bytesToB64u(iv)}.${bytesToB64u(new Uint8Array(ciphertext))}`;
}

export async function decryptBackendSecret<T>(secret: string, backendId: string, envelope: string): Promise<T> {
  if (!secret) throw new HttpError(500, 'STORAGE_SECRET_MISSING', 'STORAGE_SECRET 未配置，无法读取存储凭证。');
  const [version, ivText, cipherText] = envelope.split('.');
  // A mismatch here is an operator error (usually a rotated STORAGE_SECRET), not
  // a bug: answer 503 with an actionable code instead of a bare INTERNAL_ERROR.
  if (version !== 'v1' || !ivText || !cipherText) throw secretInvalid();
  try {
    const key = await aesKey(secret, 'decrypt');
    const plain = await crypto.subtle.decrypt(
      { name: 'AES-GCM', iv: b64uToBytes(ivText), additionalData: encoder.encode(backendId) },
      key,
      b64uToBytes(cipherText),
    );
    return JSON.parse(new TextDecoder().decode(plain)) as T;
  } catch (error) {
    if (error instanceof HttpError) throw error;
    console.error('Unable to decrypt backend credentials; STORAGE_SECRET may have been rotated', backendId, error);
    throw secretInvalid();
  }
}

function secretInvalid(): HttpError {
  return new HttpError(503, 'BACKEND_SECRET_INVALID', '存储凭证无法解密，请重新录入该后端的凭证。');
}
