import { describe, expect, it } from 'vitest';
import {
  PUBLISH_ID_METADATA,
  WRITE_ID_METADATA,
  metadataValue,
  normalizeMetadata,
  type ObjectMeta,
} from '../../../../worker/backends/types';

function meta(overrides: Partial<ObjectMeta> = {}): ObjectMeta {
  return {
    key: 'root/a.txt',
    size: 3,
    revision: 'rev-1',
    etag: '"etag-1"',
    contentType: 'text/plain',
    uploaded: new Date('2024-01-01T00:00:00Z'),
    customMetadata: {},
    ...overrides,
  };
}

describe('metadata constants', () => {
  it('pins the metadata keys written on uploads and publishes', () => {
    expect(WRITE_ID_METADATA).toBe('midoriUploadId');
    expect(PUBLISH_ID_METADATA).toBe('midoriPublishId');
  });
});

describe('normalizeMetadata', () => {
  it('lowercases every key while preserving values', () => {
    expect(normalizeMetadata({ Foo: 'a', 'X-Amz-Meta-Bar': 'B' })).toEqual({
      foo: 'a',
      'x-amz-meta-bar': 'B',
    });
  });

  it('returns an empty object for missing or empty metadata', () => {
    expect(normalizeMetadata()).toEqual({});
    expect(normalizeMetadata(undefined)).toEqual({});
    expect(normalizeMetadata({})).toEqual({});
  });

  it('lets later duplicate keys win after lowercasing', () => {
    expect(normalizeMetadata({ Foo: 'first', foo: 'second' })).toEqual({ foo: 'second' });
  });

  it('does not mutate the input object', () => {
    const input = { MixedCase: 'value' };
    normalizeMetadata(input);
    expect(input).toEqual({ MixedCase: 'value' });
  });
});

describe('metadataValue', () => {
  it('reads lowercased custom metadata keys', () => {
    const object = meta({ customMetadata: { midoriuploadid: 'upload-1' } });
    expect(metadataValue(object, 'midoriUploadId')).toBe('upload-1');
    expect(metadataValue(object, 'MIDORIUPLOADID')).toBe('upload-1');
  });

  it('returns undefined for missing keys, null and undefined meta', () => {
    expect(metadataValue(meta(), 'midoriUploadId')).toBeUndefined();
    expect(metadataValue(null, 'midoriUploadId')).toBeUndefined();
    expect(metadataValue(undefined, 'midoriUploadId')).toBeUndefined();
  });

  it('returns empty string values rather than undefined', () => {
    expect(metadataValue(meta({ customMetadata: { empty: '' } }), 'empty')).toBe('');
  });
});
