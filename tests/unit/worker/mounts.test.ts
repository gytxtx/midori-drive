import { describe, expect, it } from 'vitest';
import { HttpError } from '../../../worker/http';
import {
  type BackendRecord,
  backendFor,
  catalogMountPath,
  ensurePrefix,
  LEGACY_PRIVATE_MOUNT_ID,
  logicalCatalogPath,
  logicalMountPath,
  type MountRecord,
  mountKeyPrefix,
  mountRelativePath,
  ROOT_MOUNT_NAME,
  splitMountPath,
} from '../../../worker/mounts';
import type { Env } from '../../../worker/types';

function failure(run: () => unknown): HttpError {
  try {
    run();
  } catch (error) {
    if (error instanceof HttpError) return error;
    throw error;
  }
  throw new Error('expected an HttpError to be thrown');
}

function mount(overrides: Partial<MountRecord> = {}): MountRecord {
  return {
    id: 'mount-1',
    space: 'public',
    name: 'media',
    backendId: 'backend-1',
    rootPrefix: 'root/',
    prefixRevision: 1,
    writable: true,
    enabled: true,
    sortOrder: 1,
    ...overrides,
  };
}

describe('ensurePrefix and constants', () => {
  it('pins the mount constants and appends a trailing slash when missing', () => {
    expect(ROOT_MOUNT_NAME).toBe('/');
    expect(LEGACY_PRIVATE_MOUNT_ID).toBe('mount-r2-private');
    expect(ensurePrefix('root')).toBe('root/');
    expect(ensurePrefix('a/b')).toBe('a/b/');
    expect(ensurePrefix('')).toBe('');
    expect(ensurePrefix('root/')).toBe('root/');
    expect(ensurePrefix('/')).toBe('/');
  });
});

describe('splitMountPath', () => {
  it('splits at the first slash', () => {
    expect(splitMountPath('media/a/b.txt')).toEqual({ mountName: 'media', rel: 'a/b.txt' });
    expect(splitMountPath('media')).toEqual({ mountName: 'media', rel: '' });
    expect(splitMountPath('media/')).toEqual({ mountName: 'media', rel: '' });
  });

  it('returns null for an empty path and does not accept a leading slash as a mount', () => {
    expect(splitMountPath('')).toBeNull();
    expect(splitMountPath('/media/a')).toEqual({ mountName: '', rel: 'media/a' });
  });
});

describe('logicalMountPath and catalogMountPath', () => {
  it('keeps the root mount transparent and prefixes named mounts', () => {
    expect(logicalMountPath('/', 'a/b')).toBe('a/b');
    expect(logicalMountPath('/', '')).toBe('');
    expect(logicalMountPath('media', 'a/b')).toBe('media/a/b');
    expect(logicalMountPath('media', '')).toBe('media');
  });

  it('joins catalog paths without a trailing slash', () => {
    expect(catalogMountPath('media', 'a')).toBe('media/a');
    expect(catalogMountPath('media', '')).toBe('media');
    expect(catalogMountPath('', 'a')).toBe('/a');
  });
});

describe('logicalCatalogPath', () => {
  it('strips the root marker and the catalog double slash but leaves ordinary paths alone', () => {
    expect(logicalCatalogPath('/')).toBe('');
    expect(logicalCatalogPath('//media/a')).toBe('media/a');
    expect(logicalCatalogPath('//')).toBe('');
    expect(logicalCatalogPath('media/a')).toBe('media/a');
    expect(logicalCatalogPath('/media/a')).toBe('/media/a');
  });
});

describe('mountRelativePath', () => {
  it('returns the logical path unchanged for the root mount', () => {
    expect(mountRelativePath('/', 'anything/here')).toBe('anything/here');
    expect(mountRelativePath('/', '')).toBe('');
  });

  it('strips a named mount prefix and returns null across mounts', () => {
    expect(mountRelativePath('media', 'media')).toBe('');
    expect(mountRelativePath('media', 'media/a/b')).toBe('a/b');
    expect(mountRelativePath('media', 'other/a')).toBeNull();
    expect(mountRelativePath('media', 'mediax/a')).toBeNull();
    expect(mountRelativePath('media', '')).toBeNull();
  });
});

describe('mountKeyPrefix', () => {
  it('uses the root prefix for public mounts and ignores the username', () => {
    expect(mountKeyPrefix(mount(), 'alice')).toBe('root/');
    expect(mountKeyPrefix(mount({ rootPrefix: 'root' }))).toBe('root/');
    expect(mountKeyPrefix(mount({ rootPrefix: '' }))).toBe('');
  });

  it('appends the encoded account segment for private mounts', () => {
    const privateMount = mount({ space: 'private', rootPrefix: 'private/' });
    expect(mountKeyPrefix(privateMount, 'alice')).toBe('private/alice/');
    expect(mountKeyPrefix(privateMount, 'a b')).toBe('private/a%20b/');
    expect(mountKeyPrefix(privateMount, '张三')).toBe('private/%E5%BC%A0%E4%B8%89/');
  });

  it('rejects private mounts without an account', () => {
    const error = failure(() => mountKeyPrefix(mount({ space: 'private' })));
    expect(error.status).toBe(500);
    expect(error.code).toBe('MOUNT_ACCOUNT_REQUIRED');
  });
});

describe('backendFor', () => {
  const fakeEnv = { BUCKET: {} as R2Bucket } as Env;

  it('builds an R2 backend when the binding exists', () => {
    const backend = backendFor(fakeEnv, {
      id: 'b',
      kind: 'r2',
      name: 'r2',
      config: { binding: 'BUCKET' },
    });
    expect(backend.capabilities.has('multipart')).toBe(true);
    expect(backend.capabilities.has('serverSideCopy')).toBe(false);
  });

  it('rejects incomplete or unavailable R2 configurations', () => {
    const missingBinding = { id: 'b', kind: 'r2', name: 'r2', config: {} } satisfies BackendRecord;
    expect(failure(() => backendFor(fakeEnv, missingBinding)).code).toBe('BACKEND_UNAVAILABLE');
    expect(failure(() => backendFor({} as Env, { id: 'b', kind: 'r2', name: 'r2', config: { binding: 'PRIVATE_BUCKET' } })).code).toBe(
      'BACKEND_UNAVAILABLE',
    );
  });

  it('requires credentials and complete S3 configuration', () => {
    const record = {
      id: 'b',
      kind: 's3',
      name: 's3',
      config: {
        endpoint: 'https://s3.example.com',
        region: 'us-east-1',
        bucket: 'bucket',
        addressingMode: 'path',
      },
    } satisfies BackendRecord;
    expect(failure(() => backendFor(fakeEnv, record)).code).toBe('BACKEND_UNAVAILABLE');
    expect(
      failure(() =>
        backendFor(
          fakeEnv,
          { ...record, config: { endpoint: record.config.endpoint } },
          {
            accessKeyId: 'a',
            secretAccessKey: 'b',
          },
        ),
      ).code,
    ).toBe('BACKEND_UNAVAILABLE');
  });

  it('rejects unknown backend kinds', () => {
    const error = failure(() => backendFor(fakeEnv, { id: 'b', kind: 'ftp' as 'r2', name: 'x', config: {} }));
    expect(error.status).toBe(503);
    expect(error.code).toBe('BACKEND_UNAVAILABLE');
  });
});
