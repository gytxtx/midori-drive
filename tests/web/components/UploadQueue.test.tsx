import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { UploadProvider, useUploadQueue } from '@/upload-queue';

afterEach(() => {
  sessionStorage.clear();
  vi.unstubAllGlobals();
});

function Queue({ file }: { file: File }) {
  const { enqueueFiles, items } = useUploadQueue();
  return (
    <>
      <button type="button" onClick={() => enqueueFiles([{ file, relativePath: file.name }], { space: 'private', path: 'r2' })}>
        重新选择文件
      </button>
      <output>{items[0]?.status}</output>
    </>
  );
}

it('sends only the missing parts when a reselected file has server-side progress', async () => {
  const file = new File(['abcdef'], 'resume.txt', { lastModified: 123 });
  const token = '328468e0-a116-4f9c-8c56-cab8544755e7';
  const request = vi.fn(async (url: string, init?: RequestInit) => {
    if (url.endsWith('/init')) {
      expect(JSON.parse(String(init?.body))).toMatchObject({ name: file.name, lastModified: file.lastModified });
      return Response.json({ token, partSize: 3, parts: [{ partNumber: 1, etag: 'saved' }], status: 'active' });
    }
    if (url.includes('/part?')) return Response.json({ partNumber: 2, etag: 'new' });
    if (url.includes('/complete?')) return Response.json({ ok: true });
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal('fetch', request);
  const user = userEvent.setup();

  render(
    <UploadProvider>
      <Queue file={file} />
    </UploadProvider>,
  );
  await user.click(screen.getByRole('button', { name: '重新选择文件' }));
  expect(await screen.findByText('done')).toBeInTheDocument();
  const partRequests = request.mock.calls.filter(([url]) => url.includes('/part?'));
  expect(partRequests.map(([url]) => new URL(url, 'https://example.test').searchParams.get('part'))).toEqual(['2']);
});
