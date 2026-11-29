import { describe, expect, it } from 'vitest';
import { decryptBackendSecret, encryptBackendSecret } from '../../../worker/backend-secrets';
import { HttpError } from '../../../worker/http';

const SECRET = 'unit-test-secret';
const BACKEND = 'backend-1';

async function rejection(promise: Promise<unknown>): Promise<HttpError> {
  try {
    await promise;
  } catch (error) {
    if (error instanceof HttpError) return error;
    throw error;
  }
  throw new Error('expected the promise to reject');
}

describe('encryptBackendSecret', () => {
  it('produces a versioned iv.ciphertext envelope', async () => {
    const envelope = await encryptBackendSecret(SECRET, BACKEND, { accessKeyId: 'AKIA' });
    const parts = envelope.split('.');
    expect(parts).toHaveLength(3);
    expect(parts[0]).toBe('v1');
    // 12 byte IV => 16 base64url characters; GCM adds a 16 byte tag.
    expect(parts[1]).toHaveLength(16);
    expect(parts[2]!.length).toBeGreaterThan(16);
    expect(parts[2]).not.toContain('=');
  });

  it('never stores the plaintext', async () => {
    const envelope = await encryptBackendSecret(SECRET, BACKEND, { secretAccessKey: 'super-secret' });
    expect(envelope).not.toContain('super-secret');
    expect(envelope).not.toContain('secretAccessKey');
  });

  it('uses a fresh IV for every call', async () => {
    const first = await encryptBackendSecret(SECRET, BACKEND, { value: 1 });
    const second = await encryptBackendSecret(SECRET, BACKEND, { value: 1 });
    expect(first).not.toBe(second);
  });

  it('rejects a missing storage secret', async () => {
    const error = await rejection(encryptBackendSecret('', BACKEND, { value: 1 }));
    expect(error.status).toBe(500);
    expect(error.code).toBe('STORAGE_SECRET_MISSING');
  });
});

describe('decryptBackendSecret', () => {
  it('round-trips structured credentials', async () => {
    const value = { accessKeyId: 'AKIA', secretAccessKey: 's3cr3t', sessionToken: 'token' };
    const envelope = await encryptBackendSecret(SECRET, BACKEND, value);
    await expect(decryptBackendSecret<typeof value>(SECRET, BACKEND, envelope)).resolves.toEqual(value);
  });

  it('round-trips unicode and nested values', async () => {
    const value = { label: '张三存储', nested: { list: [1, 2, 3], ok: true } };
    const envelope = await encryptBackendSecret(SECRET, BACKEND, value);
    await expect(decryptBackendSecret<typeof value>(SECRET, BACKEND, envelope)).resolves.toEqual(value);
  });

  it('binds the ciphertext to the backend id', async () => {
    const envelope = await encryptBackendSecret(SECRET, BACKEND, { a: 1 });
    const error = await rejection(decryptBackendSecret(SECRET, 'other-backend', envelope));
    expect(error.status).toBe(503);
    expect(error.code).toBe('BACKEND_SECRET_INVALID');
  });

  it('reports a rotated storage secret as 503 BACKEND_SECRET_INVALID', async () => {
    const envelope = await encryptBackendSecret(SECRET, BACKEND, { a: 1 });
    const error = await rejection(decryptBackendSecret('wrong-secret', BACKEND, envelope));
    expect(error.status).toBe(503);
    expect(error.code).toBe('BACKEND_SECRET_INVALID');
    expect(error.message).toContain('重新录入');
  });

  it('fails when the ciphertext is tampered with', async () => {
    const envelope = await encryptBackendSecret(SECRET, BACKEND, { a: 1 });
    const [version, iv, cipher] = envelope.split('.');
    const flipped = `${cipher![0] === 'A' ? 'B' : 'A'}${cipher!.slice(1)}`;
    const tampered = `${version}.${iv}.${flipped}`;
    const error = await rejection(decryptBackendSecret(SECRET, BACKEND, tampered));
    expect(error.status).toBe(503);
    expect(error.code).toBe('BACKEND_SECRET_INVALID');
  });

  it('rejects malformed envelopes with a 503 BACKEND_SECRET_INVALID', async () => {
    for (const envelope of ['', 'v2.a.b', 'v1', 'v1.onlyiv', 'v1..cipher', 'v1.iv.']) {
      const error = await rejection(decryptBackendSecret(SECRET, BACKEND, envelope));
      expect(error.status).toBe(503);
      expect(error.code).toBe('BACKEND_SECRET_INVALID');
    }
  });

  it('rejects a missing storage secret before parsing the envelope', async () => {
    const error = await rejection(decryptBackendSecret('', BACKEND, 'v1.a.b'));
    expect(error.status).toBe(500);
    expect(error.code).toBe('STORAGE_SECRET_MISSING');
  });
});
