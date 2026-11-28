import { describe, expect, it } from 'vitest';
import { csvPreview, readPreviewText } from '../../../web/src/preview-text';

const LIMIT = 1024 * 1024;

function responseFrom(bytes: Uint8Array, headers: Record<string, string> = {}): Response {
  const body = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
  return new Response(body, { headers });
}

function utf16le(text: string): Uint8Array {
  const bytes = new Uint8Array(text.length * 2);
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index);
    bytes[index * 2] = code & 0xff;
    bytes[index * 2 + 1] = code >> 8;
  }
  return bytes;
}

function utf16be(text: string): Uint8Array {
  const bytes = utf16le(text);
  for (let index = 0; index < bytes.length; index += 2) {
    const low = bytes[index]!;
    bytes[index] = bytes[index + 1]!;
    bytes[index + 1] = low;
  }
  return bytes;
}

const concat = (...parts: Uint8Array[]): Uint8Array => {
  const out = new Uint8Array(parts.reduce((total, part) => total + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
};

describe('readPreviewText', () => {
  it('decodes UTF-8, including a byte order mark', async () => {
    await expect(readPreviewText(responseFrom(new TextEncoder().encode('hello 世界')))).resolves.toBe('hello 世界');
    await expect(
      readPreviewText(responseFrom(concat(new Uint8Array([0xef, 0xbb, 0xbf]), new TextEncoder().encode('ok')))),
    ).resolves.toBe('ok');
  });

  it('returns an empty string when the body is absent or empty', async () => {
    await expect(readPreviewText(new Response(null))).resolves.toBe('');
    await expect(readPreviewText(new Response(''))).resolves.toBe('');
  });

  it('decodes UTF-16LE and UTF-16BE byte order marks', async () => {
    await expect(
      readPreviewText(responseFrom(concat(new Uint8Array([0xff, 0xfe]), utf16le('hello 世界')))),
    ).resolves.toBe('hello 世界');
    await expect(
      readPreviewText(responseFrom(concat(new Uint8Array([0xfe, 0xff]), utf16be('hello 世界')))),
    ).resolves.toBe('hello 世界');
  });

  it('falls back to GB18030 when UTF-8 is invalid', async () => {
    // "中文" in GB18030: D6 D0 CE C4.
    await expect(readPreviewText(responseFrom(new Uint8Array([0xd6, 0xd0, 0xce, 0xc4])))).resolves.toBe('中文');
  });

  it('rejects an oversized content-length before reading', async () => {
    const response = responseFrom(new TextEncoder().encode('small'), {
      'content-length': String(LIMIT + 1),
    });
    await expect(readPreviewText(response)).rejects.toThrow('1 MB');
  });

  it('rejects a body that grows past the limit while streaming', async () => {
    await expect(readPreviewText(responseFrom(new Uint8Array(LIMIT + 1)))).rejects.toThrow('1 MB');
  });

  it('accepts a body exactly at the limit', async () => {
    const text = await readPreviewText(responseFrom(new Uint8Array(LIMIT).fill(0x61)));
    expect(text).toHaveLength(LIMIT);
  });
});

describe('csvPreview', () => {
  it('splits simple rows and fields, and yields no rows for empty input', () => {
    expect(csvPreview('a,b\nc,d')).toEqual({
      rows: [
        ['a', 'b'],
        ['c', 'd'],
      ],
      complete: true,
    });
    expect(csvPreview('')).toEqual({ rows: [], complete: true });
  });

  it('supports quoted commas, escaped quotes and newlines inside fields', () => {
    expect(csvPreview('"a,b","say ""hi"""\n1,2')).toEqual({
      rows: [
        ['a,b', 'say "hi"'],
        ['1', '2'],
      ],
      complete: true,
    });
    expect(csvPreview('"line1\nline2",b\nc,d')).toEqual({
      rows: [
        ['line1\nline2', 'b'],
        ['c', 'd'],
      ],
      complete: true,
    });
  });

  it('handles CRLF and a single trailing newline', () => {
    expect(csvPreview('a,b\r\nc,d\r\n')).toEqual({
      rows: [
        ['a', 'b'],
        ['c', 'd'],
      ],
      complete: true,
    });
  });

  it('keeps an empty last field and treats mid-field quotes literally', () => {
    expect(csvPreview('a,')).toEqual({ rows: [['a', '']], complete: true });
    expect(csvPreview('a"b,c').rows[0]).toEqual(['a"b', 'c']);
  });

  it('marks the preview incomplete beyond 30 columns', () => {
    const result = csvPreview(Array.from({ length: 31 }, (_, index) => `c${index}`).join(',') + '\n');
    expect(result.complete).toBe(false);
    expect(result.rows[0]).toHaveLength(30);
  });

  it('marks the preview incomplete beyond 200 rows', () => {
    const text = Array.from({ length: 201 }, (_, index) => `r${index}`).join('\n');
    const result = csvPreview(text);
    expect(result.complete).toBe(false);
    expect(result.rows).toHaveLength(200);
  });
});
