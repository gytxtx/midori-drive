import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDriveHarness, type DriveHarness, mountPath } from '../../helpers/drive';

const metadata = { httpMetadata: { contentType: 'text/plain' } };

describe('drive catalog', () => {
  let drive: DriveHarness;
  let owner: string;
  let privateBackendId: string;
  let publicBackendId: string;

  beforeAll(async () => {
    drive = await createDriveHarness();
    owner = await drive.login();
    const mounted = await drive.standardMounts(owner);
    privateBackendId = mounted.privateBackend.id;
    publicBackendId = mounted.publicBackend.id;
  });

  afterAll(async () => {
    await drive.dispose();
  });

  it('creates empty folders by logical path and only deletes them when empty', async () => {
    const path = mountPath('子目录');
    await drive.request('/api/v1/private/directories', 200, { method: 'POST', cookie: owner, data: { path, name: '空目录' } });

    const root = await (await drive.request(`/api/v1/private/entries?path=${mountPath('')}`, 200, { cookie: owner })).json();
    expect(root.entries.find(({ name }: { name: string }) => name === '子目录')).toEqual({ type: 'folder', name: '子目录' });

    const list = await (await drive.request('/api/v1/private/entries?path=' + encodeURIComponent(path), 200, { cookie: owner })).json();
    expect(list.entries).toEqual([{ type: 'folder', name: '空目录' }]);

    await drive.request('/api/v1/private/entries?path=' + encodeURIComponent(path) + '&type=folder', 409, {
      method: 'DELETE',
      cookie: owner,
    });
    await drive.request('/api/v1/private/entries?path=' + encodeURIComponent(path + '/空目录') + '&type=folder', 200, {
      method: 'DELETE',
      cookie: owner,
    });

    const after = await (await drive.request(`/api/v1/private/entries?path=${mountPath('')}`, 200, { cookie: owner })).json();
    expect(after.entries.some(({ name }: { name: string }) => name === '子目录')).toBe(false);
  });

  it('lists mounts at the root and rejects moves across mounts', async () => {
    await drive.seedMount({
      id: 'mount-m2',
      space: 'private',
      name: 'm2',
      backendId: privateBackendId,
      rootPrefix: 'm2/',
    });

    const publicRoot = await (await drive.request('/api/v1/public/entries', 200)).json();
    expect(publicRoot.entries).toEqual([{ type: 'folder', name: 'r2' }]);
    const privateRoot = await (await drive.request('/api/v1/private/entries', 200, { cookie: owner })).json();
    expect(privateRoot.entries).toEqual([
      { type: 'folder', name: 'r2' },
      { type: 'folder', name: 'm2' },
    ]);

    expect(await drive.uploadPrivateAt(owner, 'm2', '', 'm2.txt', 'm2 content')).toBe('m2/admin/m2.txt');
    expect(await (await drive.request('/api/v1/private/files/m2/m2.txt', 200, { cookie: owner })).text()).toBe('m2 content');

    const r2File = await drive.uploadPrivate(owner, 'admin', '', 'r2-file.txt', 'r2 content');
    const moved = await drive.request('/api/v1/private/moves', 400, {
      method: 'POST',
      cookie: owner,
      data: { folder: 'm2', files: [{ path: 'r2/r2-file.txt', version: r2File!.version }] },
    });
    expect((await moved.json()).error).toBe('CROSS_MOUNT_MOVE');
    expect(await (await drive.request('/api/v1/private/files/r2/r2-file.txt', 200, { cookie: owner })).text()).toBe('r2 content');
  });

  it('refuses to merge files onto one path and succeeds after the conflict is resolved', async () => {
    const itemPath = mountPath('move-origin/item.txt');
    const secondPath = mountPath('move-origin/second.txt');
    const item = await drive.uploadPrivate(owner, 'admin', 'move-origin', 'item.txt', 'keep this file');
    const second = await drive.uploadPrivate(owner, 'admin', 'move-origin', 'second.txt', 'second item');
    await drive.request('/api/v1/private/directories', 200, {
      method: 'POST',
      cookie: owner,
      data: { path: mountPath(''), name: 'move-target' },
    });
    await drive.uploadPrivate(owner, 'admin', 'move-target', 'conflict.txt', 'existing');

    const conflict = await drive.request('/api/v1/private/moves', 409, {
      method: 'POST',
      cookie: owner,
      data: {
        folder: mountPath('move-target'),
        files: [
          { path: itemPath, version: item!.version, name: 'renamed.txt' },
          { path: secondPath, version: second!.version, name: 'conflict.txt' },
        ],
      },
    });
    expect((await conflict.json()).error).toBe('ALREADY_EXISTS');
    await drive.request('/api/v1/private/files/' + mountPath('move-target/renamed.txt'), 404, { cookie: owner });

    await drive.request('/api/v1/private/moves', 200, {
      method: 'POST',
      cookie: owner,
      data: {
        folder: mountPath('move-target'),
        files: [
          { path: itemPath, version: item!.version, name: 'renamed.txt' },
          { path: secondPath, version: second!.version },
        ],
      },
    });
    await drive.request('/api/v1/private/files/' + itemPath, 404, { cookie: owner });
    expect(await (await drive.request('/api/v1/private/files/' + mountPath('move-target/second.txt'), 200, { cookie: owner })).text()).toBe(
      'second item',
    );
    expect(
      await (await drive.request('/api/v1/private/files/' + mountPath('move-target/renamed.txt'), 200, { cookie: owner })).text(),
    ).toBe('keep this file');
  });

  it('moves and renames a private directory without letting an in-flight upload recreate it', async () => {
    const username = 'folder-mover';
    const { cookie } = await drive.seedSession({ id: username, username, role: 'member' });
    const source = mountPath('moving-tree');
    const destination = mountPath('tree-destination/renamed-tree');
    const file = await drive.uploadPrivate(cookie, username, 'moving-tree/child', 'shared.txt', 'shared file');
    await drive.request('/api/v1/private/directories', 200, {
      method: 'POST',
      cookie,
      data: { path: source, name: 'empty' },
    });
    await drive.request('/api/v1/private/directories', 200, {
      method: 'POST',
      cookie,
      data: { path: mountPath(''), name: 'tree-destination' },
    });
    const share = await drive.request('/api/v1/shares', 201, {
      method: 'POST',
      cookie,
      data: { path: `${source}/child/shared.txt`, version: file?.version },
    });
    const { id: shareId } = await share.json();
    for (const path of [source, `${source}/child`]) {
      await drive.request('/api/v1/folder-shortcuts/favorites', 200, {
        method: 'PUT',
        cookie,
        data: { space: 'private', path },
      });
    }
    const pending = await drive.prepareUpload(cookie, 'moving-tree/child/pending', 'new.txt', 'in flight');
    const unrelated = await drive.prepareUpload(cookie, 'moving-tree-other', 'keep.txt', 'unrelated');

    await drive.request('/api/v1/private/moves', 200, {
      method: 'POST',
      cookie,
      data: { folder: mountPath('tree-destination'), directory: { path: source, name: 'renamed-tree' } },
    });
    await drive.restartDriveState();
    expect(await (await drive.finishUpload(cookie, pending, 409)).json()).toMatchObject({ error: 'DESTINATION_CHANGED' });
    await drive.finishUpload(cookie, unrelated);
    expect(await drive.privateBucket.head(`uploads/${username}/moving-tree/child/pending/new.txt`)).toBeNull();
    expect(await drive.privateBucket.head(`uploads/${username}/moving-tree/child/shared.txt`)).not.toBeNull();
    await drive.request(`/api/v1/private/files/${source}/child/shared.txt`, 404, { cookie });
    expect(await (await drive.request(`/api/v1/private/files/${destination}/child/shared.txt`, 200, { cookie })).text()).toBe(
      'shared file',
    );
    expect(await (await drive.request(`/api/v1/shares/${shareId}/content`, 200)).text()).toBe('shared file');
    const { entries } = await (await drive.request(`/api/v1/private/entries?path=${destination}`, 200, { cookie })).json();
    expect(entries).toEqual([
      { type: 'folder', name: 'child' },
      { type: 'folder', name: 'empty' },
    ]);
    const root = await (await drive.request(`/api/v1/private/entries?path=${mountPath('')}`, 200, { cookie })).json();
    expect(root.entries).not.toContainEqual({ type: 'folder', name: 'moving-tree' });
    const { favorites } = await (await drive.request('/api/v1/folder-shortcuts', 200, { cookie })).json();
    expect(favorites).toEqual(expect.arrayContaining([`${destination}/child`, destination].map((path) => ({ space: 'private', path }))));
    expect(favorites).not.toContainEqual({ space: 'private', path: source });
  });

  it('refuses a private directory move into an existing target, its own tree, or another mount', async () => {
    const source = mountPath('protected-tree');
    await drive.uploadPrivate(owner, 'admin', 'protected-tree/child', 'keep.txt', 'original content');
    await drive.uploadPrivate(owner, 'admin', '', 'occupied.txt', 'existing file');
    await drive.request('/api/v1/private/directories', 200, {
      method: 'POST',
      cookie: owner,
      data: { path: mountPath(''), name: 'occupied-folder' },
    });
    await drive.seedMount({
      id: 'mount-tree-other',
      space: 'private',
      name: 'tree-other',
      backendId: privateBackendId,
      rootPrefix: 'tree-other/',
    });
    const move = (folder: string, name: string, status: number) =>
      drive.request('/api/v1/private/moves', status, {
        method: 'POST',
        cookie: owner,
        data: { folder, directory: { path: source, name } },
      });
    for (const name of ['occupied.txt', 'occupied-folder']) {
      expect(await (await move(mountPath(''), name, 409)).json()).toMatchObject({ error: 'ALREADY_EXISTS' });
    }
    expect(await (await move(`${source}/child`, 'recursive', 409)).json()).toMatchObject({ error: 'DIRECTORY_MOVE_INTO_SELF' });
    expect(await (await move('tree-other', 'new-tree', 400)).json()).toMatchObject({ error: 'CROSS_MOUNT_MOVE' });
    expect(await (await drive.request(`/api/v1/private/files/${source}/child/keep.txt`, 200, { cookie: owner })).text()).toBe(
      'original content',
    );
    expect(await (await drive.request(`/api/v1/private/files/${mountPath('occupied.txt')}`, 200, { cookie: owner })).text()).toBe(
      'existing file',
    );
  });

  it('renames a directory directly under the private root mount', async () => {
    await drive.seedMount({ id: 'private-root', space: 'private', name: '/', backendId: privateBackendId, rootPrefix: 'root-private/' });
    const key = await drive.uploadPrivateAt(owner, '/', 'root-tree/nested', 'keep.txt', 'root content');
    const body = { folder: '', directory: { path: 'root-tree', name: 'r2' } };
    const conflict = await drive.request('/api/v1/private/moves', 409, { method: 'POST', cookie: owner, data: body });
    expect(await conflict.json()).toMatchObject({ error: 'ALREADY_EXISTS' });
    await drive.request('/api/v1/private/moves', 200, {
      method: 'POST',
      cookie: owner,
      data: { ...body, directory: { ...body.directory, name: 'root-renamed' } },
    });
    await drive.request('/api/v1/private/files/root-tree/nested/keep.txt', 404, { cookie: owner });
    expect(await (await drive.request('/api/v1/private/files/root-renamed/nested/keep.txt', 200, { cookie: owner })).text()).toBe(
      'root content',
    );
    expect(await drive.privateBucket.head(key)).not.toBeNull();
  });

  it('serves a root mount directly without shadowing named mounts', async () => {
    const root = await drive.createR2Backend(owner, 201, 'Root public R2', 'BUCKET', {
      space: 'public',
      name: '/',
      rootPrefix: 'root-public/',
    });
    const rootMount = (await drive.storageSnapshot(owner)).mounts.find(
      ({ backendId, space }) => backendId === root.id && space === 'public',
    )!;
    expect(rootMount.name).toBe('/');

    const duplicate = await drive.createR2Backend(owner, 409, 'Duplicate root', 'BUCKET', {
      space: 'public',
      name: '/',
      rootPrefix: 'other-root/',
    });
    expect(duplicate.error).toBe('MOUNT_NAME_TAKEN');

    await Promise.all([
      drive.publicBucket.put('root-public/README.md', 'root readme', metadata),
      drive.publicBucket.put('root-public/archive/direct.txt', 'root public data', metadata),
      drive.publicBucket.put('root-public/r2', 'shadowed file', metadata),
      drive.publicBucket.put('root-public/r2/direct.txt', 'shadowed folder', metadata),
    ]);

    const listing = await (await drive.request('/api/v1/public/entries', 200)).json();
    expect(listing.rootMount).toEqual({ writable: true, namedMounts: ['r2'] });
    expect(listing.entries.filter(({ name }: { name: string }) => name === 'r2')).toEqual([{ type: 'folder', name: 'r2' }]);
    expect(await (await drive.request('/api/v1/public/files/archive/direct.txt', 200)).text()).toBe('root public data');
    expect((await (await drive.request('/api/v1/public/readme', 200)).json()).content).toBe('root readme');
    const search = await (await drive.request('/api/v1/public/search?q=direct', 200)).json();
    expect(search.files.map(({ path }: { path: string }) => path)).toEqual(['archive/direct.txt']);

    // The named mount keeps ownership of its path.
    await drive.request('/api/v1/public/files/r2/direct.txt', 404);
    await drive.request('/api/v1/public/directories', 409, { method: 'POST', cookie: owner, data: { path: '/', name: 'r2' } });
    await drive.request('/api/v1/public/directories', 200, { method: 'POST', cookie: owner, data: { path: '/', name: 'root-folder' } });
    await drive.request('/api/v1/public/entries?path=root-folder&type=folder', 200, { method: 'DELETE', cookie: owner });

    const bytes = Buffer.from('public root upload');
    const upload = await (
      await drive.request('/api/v1/public/uploads', 200, {
        method: 'POST',
        cookie: owner,
        data: { path: '/', name: 'root-upload.txt', size: bytes.length, contentType: 'text/plain' },
      })
    ).json();
    const part = await (
      await drive.request('/api/v1/public/uploads/' + encodeURIComponent(upload.token) + '/parts/1', 200, {
        method: 'PUT',
        cookie: owner,
        data: bytes,
      })
    ).json();
    const completed = await (
      await drive.request('/api/v1/public/uploads/' + encodeURIComponent(upload.token) + '/completion', 200, {
        method: 'POST',
        cookie: owner,
        data: { parts: [part] },
      })
    ).json();
    expect(completed.path).toBe('root-upload.txt');
    expect(await (await drive.request('/api/v1/public/files/root-upload.txt', 200)).text()).toBe('public root upload');

    const snapshot = await drive.storageSnapshot(owner);
    const mountedRoot = snapshot.mounts.find(({ space, name }) => space === 'public' && name === '/')!;
    await drive.request(`/api/v1/admin/storage/mounts/${mountedRoot.id}`, 200, {
      method: 'PUT',
      cookie: owner,
      data: { name: 'relocated' },
    });
    await drive.request('/api/v1/public/files/root-upload.txt', 404);
    expect(await (await drive.request('/api/v1/public/files/relocated/root-upload.txt', 200)).text()).toBe('public root upload');
  });

  it('renames a mount without moving stored objects', async () => {
    await drive.seedMount({
      id: 'mount-rename',
      space: 'private',
      name: 'renameme',
      backendId: privateBackendId,
      rootPrefix: 'rename/',
    });
    expect(await drive.uploadPrivateAt(owner, 'renameme', 'docs', 'moved.txt', 'rename content')).toBe('rename/admin/docs/moved.txt');

    await drive.request('/api/v1/admin/storage/mounts/mount-rename', 200, {
      method: 'PUT',
      cookie: owner,
      data: { name: 'renamed' },
    });

    await drive.request('/api/v1/private/files/renameme/docs/moved.txt', 404, { cookie: owner });
    expect(await (await drive.request('/api/v1/private/files/renamed/docs/moved.txt', 200, { cookie: owner })).text()).toBe(
      'rename content',
    );
    expect(await (await drive.privateBucket.get('rename/admin/docs/moved.txt'))!.text()).toBe('rename content');

    const root = await (await drive.request('/api/v1/private/entries', 200, { cookie: owner })).json();
    const names = root.entries.map(({ name }: { name: string }) => name);
    expect(names).toContain('renamed');
    expect(names).not.toContain('renameme');
  });

  it('merges shortcuts when a named mount is renamed onto an existing shortcut path', async () => {
    // A fresh root mount makes `newdocs/…` a valid root-mount path, so the same
    // account can already hold a shortcut there before the rename.
    const root = await drive.createR2Backend(owner, 201, 'Shortcut public root', 'BUCKET', {
      space: 'public',
      name: '/',
      rootPrefix: 'shortcut-root/',
    });
    const rootMount = (await drive.storageSnapshot(owner)).mounts.find(
      ({ backendId, space }) => backendId === root.id && space === 'public',
    );
    expect(rootMount?.name).toBe('/');
    await drive.seedMount({
      id: 'mount-shortcut',
      space: 'public',
      name: 'olddocs',
      backendId: publicBackendId,
      rootPrefix: 'olddocs/',
    });

    const shortcut = (action: 'favorite' | 'visit', path: string) =>
      drive.request(action === 'favorite' ? '/api/v1/folder-shortcuts/favorites' : '/api/v1/folder-shortcuts/visits', 200, {
        method: action === 'favorite' ? 'PUT' : 'POST',
        cookie: owner,
        data: { path, space: 'public' },
      });
    await shortcut('favorite', 'olddocs/reports');
    await shortcut('visit', 'olddocs/reports');
    await shortcut('favorite', 'newdocs/reports');
    await shortcut('visit', 'newdocs/reports');

    const renamed = await (
      await drive.request('/api/v1/admin/storage/mounts/mount-shortcut', 200, {
        method: 'PUT',
        cookie: owner,
        data: { name: 'newdocs' },
      })
    ).json();
    expect(renamed.name).toBe('newdocs');

    // Both shortcut rows collapse into one merged row at the new path.
    const { favorites, recent } = await (await drive.request('/api/v1/folder-shortcuts', 200, { cookie: owner })).json();
    expect(favorites).toEqual([{ space: 'public', path: 'newdocs/reports' }]);
    expect(recent).toEqual([{ space: 'public', path: 'newdocs/reports' }]);
  });
});
