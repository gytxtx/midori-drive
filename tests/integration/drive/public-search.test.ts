import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createDriveHarness, type DriveHarness } from '../../helpers/drive';

type SearchPage = {
  files: { path: string }[];
  complete: boolean;
  cursor: string | null;
};

describe('public search pagination', () => {
  let drive: DriveHarness;
  let cookie: string;
  let backendId: string;

  beforeAll(async () => {
    drive = await createDriveHarness();
    cookie = await drive.login();
    const { publicBackend } = await drive.standardMounts(cookie);
    backendId = publicBackend.id;
  });

  afterAll(async () => {
    await drive.dispose();
  });

  async function search(query: string, cursor?: string, path = ''): Promise<SearchPage> {
    const params = new URLSearchParams({ q: query, path });
    if (cursor !== undefined) params.set('cursor', cursor);
    return (await drive.request(`/api/v1/public/search?${params}`, 200)).json();
  }

  it('resumes the remaining mounts without revisiting completed mounts when a scan hits its page limit', async () => {
    const names = ['atlas-a', 'atlas-b', 'atlas-c', 'atlas-d', 'atlas-e', 'atlas-f'];
    for (const name of names) {
      const rootPrefix = `scan/${name}/`;
      await drive.seedMount({ id: name, space: 'public', name, backendId, rootPrefix });
      await drive.publicBucket.put(`${rootPrefix}atlas.txt`, 'match');
    }
    await drive.publicBucket.put('public/atlas.txt', 'match');

    const first = await search('atlas');
    expect(first.files).toHaveLength(5);
    expect(first.complete).toBe(false);
    expect(first.cursor).toBeTruthy();

    for (const [q, path, cursor] of [
      ['other', '', first.cursor!],
      ['atlas', 'r2/other', first.cursor!],
      ['atlas', '', `A${first.cursor!.slice(1)}`],
    ]) {
      const rejected = await drive.request(`/api/v1/public/search?${new URLSearchParams({ q, path, cursor })}`, 400);
      expect(await rejected.json()).toMatchObject({ error: 'BAD_CURSOR' });
    }

    const next = await search('atlas', first.cursor!);
    expect(next.complete).toBe(true);
    expect(next.cursor).toBeNull();
    expect([...first.files, ...next.files].map(({ path }) => path).sort()).toEqual([...names, 'r2'].map((name) => `${name}/atlas.txt`));
    await drive.request('/api/v1/admin/storage/mounts/atlas-a', 200, { method: 'PUT', cookie, data: { name: 'atlas-renamed' } });
    const oldCursor = new URLSearchParams({ q: 'atlas', cursor: first.cursor! });
    const rejected = await drive.request(`/api/v1/public/search?${oldCursor}`, 400);
    expect(await rejected.json()).toMatchObject({ error: 'BAD_CURSOR' });
  });

  it('resumes within a storage page without repeating or skipping matches after earlier objects are removed', async () => {
    const names = Array.from({ length: 165 }, (_, index) => `needle-${String(index).padStart(3, '0')}.txt`);
    for (let offset = 0; offset < names.length; offset += 50) {
      await Promise.all(names.slice(offset, offset + 50).map((name) => drive.publicBucket.put(`public/cap/${name}`, 'match')));
    }
    const paths = names.map((name) => `r2/cap/${name}`);
    const first = await search('needle', undefined, 'r2/cap');
    expect(first.files.map(({ path }) => path)).toEqual(paths.slice(0, 150));
    expect(first.complete).toBe(false);
    expect(first.cursor).toBeTruthy();

    // A live listing can change before the continuation. Remove a prior match and the boundary itself.
    await drive.publicBucket.delete([`public/cap/${names[0]}`, `public/cap/${names[149]}`]);
    const next = await search('needle', first.cursor!, 'r2/cap');
    expect(next.files.map(({ path }) => path)).toEqual(paths.slice(150));
    expect(next.complete).toBe(true);
    expect(next.cursor).toBeNull();
  });

  it('continues two unfinished mounts from their own storage cursors', async () => {
    const names = ['00-active-a', '00-active-b'];
    for (const name of [...names, '00-empty-c', '00-empty-d', '00-empty-e']) {
      await drive.seedMount({ id: name, space: 'public', name, backendId, rootPrefix: `progress/${name}/` });
    }
    // Miniflare limits R2 listings that request HTTP metadata to 100 objects.
    for (let offset = 0; offset <= 100; offset += 50) {
      await Promise.all(
        names.flatMap((name) =>
          Array.from({ length: Math.min(50, 101 - offset) }, (_, index) => {
            const entry = offset + index;
            const suffix = entry === 0 || entry === 100 ? 'beacon' : 'filler';
            return drive.publicBucket.put(`progress/${name}/${String(entry).padStart(3, '0')}-${suffix}.txt`, 'x');
          }),
        ),
      );
    }

    let page = await search('beacon');
    const paths = page.files.map(({ path }) => path);
    expect(paths).toEqual(names.map((name) => `${name}/000-beacon.txt`));
    for (let request = 0; page.cursor && request < 4; request += 1) {
      page = await search('beacon', page.cursor);
      paths.push(...page.files.map(({ path }) => path));
    }
    expect(page.complete).toBe(true);
    expect(page.cursor).toBeNull();
    expect(paths.sort()).toEqual(names.flatMap((name) => [`${name}/000-beacon.txt`, `${name}/100-beacon.txt`]));
  });
});
