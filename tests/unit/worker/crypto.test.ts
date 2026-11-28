import { describe, expect, it } from 'vitest';
import {
  b64uToBuffer,
  b64uToBytes,
  bytesToB64u,
  bytesToHex,
  hexToBytes,
  hmac,
  randomBytes,
  sha256,
  signJson,
  timingSafeEqual,
  verifyJson,
} from '../../../worker/crypto';

const hex = (bytes: Uint8Array) =>
  [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');

describe('base64url', () => {
  it('encodes without padding and uses the URL safe alphabet', () => {
    expect(bytesToB64u(new Uint8Array([0xfb, 0xff]))).toBe('-_8');
    expect(bytesToB64u(new Uint8Array([0]))).toBe('AA');
    expect(bytesToB64u(new Uint8Array(0))).toBe('');
  });

  it('round-trips arbitrary bytes and exposes them as an ArrayBuffer', () => {
    const bytes = new Uint8Array([0, 1, 2, 250, 251, 252, 253, 254, 255]);
    expect(b64uToBytes(bytesToB64u(bytes))).toEqual(bytes);
    expect(new Uint8Array(b64uToBuffer('AQID'))).toEqual(new Uint8Array([1, 2, 3]));
  });

  it('accepts padded and unpadded input', () => {
    expect(b64uToBytes('aGk=')).toEqual(new Uint8Array([0x68, 0x69]));
    expect(b64uToBytes('aGk')).toEqual(new Uint8Array([0x68, 0x69]));
  });
});

describe('hex helpers', () => {
  it('encodes and decodes bytes', () => {
    expect(bytesToHex(new Uint8Array([0, 1, 15, 16, 255]))).toBe('00010f10ff');
    expect(hexToBytes('00010f10ff')).toEqual(new Uint8Array([0, 1, 15, 16, 255]));
  });

  it('handles empty input and pads odd-length input with a leading zero nibble', () => {
    expect(bytesToHex(new Uint8Array(0))).toBe('');
    expect(hexToBytes('')).toEqual(new Uint8Array(0));
    expect(hexToBytes('f')).toEqual(new Uint8Array([0x0f]));
    expect(hexToBytes('abc')).toEqual(new Uint8Array([0x0a, 0xbc]));
  });
});

describe('timingSafeEqual', () => {
  it('compares bytes and rejects different lengths', () => {
    expect(timingSafeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(true);
    expect(timingSafeEqual(new Uint8Array([1, 2, 3]), new Uint8Array([1, 2, 4]))).toBe(false);
    expect(timingSafeEqual(new Uint8Array([9, 2, 3]), new Uint8Array([1, 2, 3]))).toBe(false);
    expect(timingSafeEqual(new Uint8Array(0), new Uint8Array(0))).toBe(true);
    expect(timingSafeEqual(new Uint8Array(0), new Uint8Array(1))).toBe(false);
  });
});

describe('sha256', () => {
  it('hashes empty input and UTF-8 bytes', async () => {
    expect(hex(await sha256(new Uint8Array(0)))).toBe(
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855',
    );
    expect(hex(await sha256(new TextEncoder().encode('abc')))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });
});

describe('hmac', () => {
  it('matches RFC 4231 test case 1', async () => {
    const signature = await hmac('\u000b'.repeat(20), 'Hi There');
    expect(hex(signature)).toBe('b0344c61d8db38535ca8afceaf0bf12b881dc200c9833da726e9376c2e32cff7');
  });

  it('differs by secret and message and accepts byte input', async () => {
    const base = await hmac('secret', 'message');
    expect(hex(base)).not.toBe(hex(await hmac('secret', 'message2')));
    expect(hex(base)).not.toBe(hex(await hmac('secret2', 'message')));
    expect(await hmac('secret', new TextEncoder().encode('abc'))).toEqual(await hmac('secret', 'abc'));
    expect(base).toHaveLength(32);
  });
});

describe('signJson and verifyJson', () => {
  it('round-trips JSON payloads, including unicode', async () => {
    const value = { accountId: 'owner', tags: ['a', 'b'], nested: { ok: true }, name: '张三', emoji: '🌱' };
    const token = await signJson('secret', value);
    expect(token.split('.')).toHaveLength(2);
    await expect(verifyJson<typeof value>('secret', token)).resolves.toEqual(value);
  });

  it('returns null for a wrong secret or a tampered signature', async () => {
    const token = await signJson('secret', { ok: true });
    await expect(verifyJson('other', token)).resolves.toBeNull();
    await expect(verifyJson('secret', `${token}x`)).resolves.toBeNull();
  });

  it('returns null when the body is swapped but the signature kept', async () => {
    const token = await signJson('secret', { admin: false });
    const [, signature] = token.split('.');
    const forgedBody = bytesToB64u(new TextEncoder().encode(JSON.stringify({ admin: true })));
    await expect(verifyJson('secret', `${forgedBody}.${signature}`)).resolves.toBeNull();
  });

  it('returns null for structurally invalid tokens', async () => {
    for (const token of [null, '', 'nodot', '.sig', 'body.', 'a.b.c', '!!!.???']) {
      await expect(verifyJson('secret', token)).resolves.toBeNull();
    }
  });
});

describe('randomBytes', () => {
  it('returns the requested number of fresh bytes', () => {
    expect(randomBytes(16)).toHaveLength(16);
    expect(randomBytes(0)).toHaveLength(0);
    expect(randomBytes(16)).not.toEqual(randomBytes(16));
  });
});
