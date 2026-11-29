import { describe, expect, it } from 'vitest';
import { b64uToBuffer, bufferToB64u } from '../../../shared/base64url';
import { passkeysSupported } from '../../../web/src/passkeys';

describe('bufferToB64u', () => {
  it('encodes without padding and with the URL safe alphabet', () => {
    expect(bufferToB64u(new Uint8Array([0xfb, 0xff]).buffer)).toBe('-_8');
    expect(bufferToB64u(new Uint8Array([0x68, 0x69]).buffer)).toBe('aGk');
    expect(bufferToB64u(new ArrayBuffer(0))).toBe('');
  });

  it('round-trips arbitrary bytes', () => {
    const bytes = new Uint8Array(256);
    for (let index = 0; index < bytes.length; index += 1) bytes[index] = index;
    expect(new Uint8Array(b64uToBuffer(bufferToB64u(bytes.buffer)))).toEqual(bytes);
  });
});

describe('b64uToBuffer', () => {
  it('decodes padded and unpadded base64url', () => {
    expect(new Uint8Array(b64uToBuffer('aGk='))).toEqual(new Uint8Array([0x68, 0x69]));
    expect(new Uint8Array(b64uToBuffer('aGk'))).toEqual(new Uint8Array([0x68, 0x69]));
    expect(new Uint8Array(b64uToBuffer('-_8'))).toEqual(new Uint8Array([0xfb, 0xff]));
  });

  it('returns a real ArrayBuffer of the decoded length', () => {
    const buffer = b64uToBuffer('AQID');
    expect(buffer).toBeInstanceOf(ArrayBuffer);
    expect(buffer.byteLength).toBe(3);
  });

  it('decodes an empty string to an empty buffer', () => {
    expect(b64uToBuffer('').byteLength).toBe(0);
  });
});

describe('passkeysSupported', () => {
  it('is false in a Node environment without window or PublicKeyCredential', () => {
    expect(typeof window).toBe('undefined');
    expect(passkeysSupported()).toBe(false);
  });
});
