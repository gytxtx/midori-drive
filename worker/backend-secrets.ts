import { b64uToBytes, bytesToB64u } from './crypto';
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

/** `v1.<iv>.<ciphertext>`, AES-GCM with the backend id as additional data. */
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
  if (version !== 'v1' || !ivText || !cipherText) throw new HttpError(500, 'BACKEND_SECRET_INVALID');
  const key = await aesKey(secret, 'decrypt');
  const plain = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv: b64uToBytes(ivText), additionalData: encoder.encode(backendId) },
    key,
    b64uToBytes(cipherText),
  );
  return JSON.parse(new TextDecoder().decode(plain)) as T;
}
