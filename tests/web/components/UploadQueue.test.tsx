import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, expect, it, vi } from 'vitest';
import { UploadProvider, useUploadQueue } from '@/upload-queue';

afterEach(() => {
  sessionStorage.clear();
  vi.restoreAllMocks();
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

function UploadResult({ file }: { file: File }) {
  const { enqueueFiles, items, notice } = useUploadQueue();
  return (
    <>
      <button
        type="button"
        onClick={() => {
          const upload = { file, relativePath: file.name };
          const target = { space: 'private', path: 'r2' } as const;
          enqueueFiles([upload], target);
          enqueueFiles([upload], target);
        }}
      >
        重复拖入
      </button>
      <button type="button" onClick={() => enqueueFiles([{ file, relativePath: file.name }], { space: 'private', path: 'r2' })}>
        重新选择文件
      </button>
      <output data-testid="count">{items.length}</output>
      <output data-testid="notice">{notice ?? ''}</output>
      <output data-testid="error">{items[0]?.error ?? ''}</output>
      <output>{items[0]?.status}</output>
    </>
  );
}

function savedManagedSession(file: File, token: string) {
  sessionStorage.setItem(
    `md-private-upload:r2:${file.name}:${file.size}:${file.lastModified}`,
    JSON.stringify({
      token,
      partSize: file.size,
      parts: [],
      savedAt: Date.now(),
      name: file.name,
      size: file.size,
      managed: true,
    }),
  );
}

it('sends only the missing parts when a reselected file has server-side progress', async () => {
  const file = new File(['abcdef'], 'resume.txt', { lastModified: 123 });
  const token = '328468e0-a116-4f9c-8c56-cab8544755e7';
  const request = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === '/api/v1/private/uploads') {
      expect(JSON.parse(String(init?.body))).toMatchObject({ name: file.name, lastModified: file.lastModified });
      return Response.json({ token, partSize: 3, parts: [{ partNumber: 1, etag: 'saved' }], status: 'active' });
    }
    if (url.includes('/parts/')) return Response.json({ partNumber: 2, etag: 'new' });
    if (url.endsWith('/completion')) return Response.json({ ok: true });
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
  const partRequests = request.mock.calls.filter(([url]) => url.includes('/parts/'));
  expect(partRequests.map(([url]) => url.split('/parts/')[1])).toEqual(['2']);
});

it('skips a file that is already queued instead of starting a second upload', async () => {
  const file = new File(['abcdef'], 'twice.txt', { lastModified: 42 });
  const request = vi.fn(() => new Promise<Response>(() => undefined));
  vi.stubGlobal('fetch', request);
  const user = userEvent.setup();

  render(
    <UploadProvider>
      <UploadResult file={file} />
    </UploadProvider>,
  );

  await user.click(screen.getByRole('button', { name: '重复拖入' }));
  await user.click(screen.getByRole('button', { name: '重新选择文件' }));

  expect(screen.getByTestId('count')).toHaveTextContent('1');
  expect(screen.getByTestId('notice')).toHaveTextContent('已在队列中');
  expect(request).toHaveBeenCalledTimes(1);
});

it('shows the localized message when a part is rejected as UPLOAD_BUSY', async () => {
  const file = new File(['abcdef'], 'busy.txt', { lastModified: 7 });
  const request = vi.fn(async (url: string) => {
    if (url === '/api/v1/private/uploads') return Response.json({ token: 'token-busy', partSize: 3 });
    if (url.includes('/parts/')) {
      return new Response(JSON.stringify({ error: 'UPLOAD_BUSY', message: '上传正在处理，请稍后重试。' }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      });
    }
    throw new Error(`Unexpected request: ${url}`);
  });
  vi.stubGlobal('fetch', request);
  const user = userEvent.setup();

  render(
    <UploadProvider>
      <UploadResult file={file} />
    </UploadProvider>,
  );
  await user.click(screen.getByRole('button', { name: '重新选择文件' }));

  expect(await screen.findByText('上传正在处理，请稍后重试。')).toBeInTheDocument();
  expect(screen.queryByText(/分片 \d+ 上传失败/)).not.toBeInTheDocument();
});

it('shows the invalid destination without asking to overwrite', async () => {
  const file = new File(['test'], '2.webm', { lastModified: 8 });
  const request = vi.fn(async () => Response.json({ error: 'NOT_A_DIRECTORY' }, { status: 409 }));
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  vi.stubGlobal('fetch', request);
  const user = userEvent.setup();

  render(
    <UploadProvider>
      <UploadResult file={file} />
    </UploadProvider>,
  );
  await user.click(screen.getByRole('button', { name: '重新选择文件' }));

  expect(await screen.findByText('此路径是文件，无法作为目录打开。')).toBeInTheDocument();
  expect(confirm).not.toHaveBeenCalled();
  expect(request).toHaveBeenCalledTimes(1);
});

it('reinitializes a resumed session invalidated by a mount rename', async () => {
  const file = new File(['abcdef'], 'renamed.txt', { lastModified: 11 });
  const oldToken = '328468e0-a116-4f9c-8c56-cab8544755e7';
  const newToken = '19a2b083-6a1f-4a44-9f95-bab7e0b8b7c4';
  savedManagedSession(file, oldToken);
  const calls: string[] = [];
  const request = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === `/api/v1/private/uploads/${oldToken}` && init?.method === 'DELETE') {
      calls.push('abort');
      return Response.json({ ok: true });
    }
    if (url === `/api/v1/private/uploads/${oldToken}`) {
      calls.push('session');
      return new Response(JSON.stringify({ error: 'SOURCE_CHANGED', message: '存储位置已重命名，请重新上传。' }), {
        status: 409,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url === '/api/v1/private/uploads') {
      calls.push('init');
      return Response.json({ token: newToken, partSize: file.size, parts: [], status: 'active' });
    }
    if (url.includes('/parts/')) return Response.json({ partNumber: 1, etag: 'fresh' });
    if (url.endsWith('/completion')) return Response.json({ ok: true });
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
  expect(calls).toEqual(['session', 'abort', 'init']);
  expect(sessionStorage.getItem(`md-private-upload:r2:${file.name}:${file.size}:${file.lastModified}`)).toBeNull();
});

it('aborts and reinitializes when a part is rejected as SOURCE_CHANGED', async () => {
  const file = new File(['abcdef'], 'moved.txt', { lastModified: 12 });
  const oldToken = '9f9a1f38-0a06-4a63-9c8c-6b5b3f9a1f38';
  const newToken = '2f8fc1a2-f2b0-44f1-a8b4-1c1a7d8c2f8f';
  savedManagedSession(file, oldToken);
  let partAttempt = 0;
  const request = vi.fn(async (url: string, init?: RequestInit) => {
    if (url === `/api/v1/private/uploads/${oldToken}` && init?.method === 'DELETE') return Response.json({ ok: true });
    if (url === `/api/v1/private/uploads/${oldToken}`)
      return Response.json({ token: oldToken, partSize: file.size, parts: [], status: 'active' });
    if (url === '/api/v1/private/uploads') return Response.json({ token: newToken, partSize: file.size, parts: [], status: 'active' });
    if (url.includes('/parts/')) {
      partAttempt += 1;
      if (partAttempt === 1) {
        return new Response(JSON.stringify({ error: 'SOURCE_CHANGED', message: '存储位置已重命名，请重新上传。' }), {
          status: 409,
          headers: { 'content-type': 'application/json' },
        });
      }
      return Response.json({ partNumber: 1, etag: 'fresh' });
    }
    if (url.endsWith('/completion')) return Response.json({ ok: true });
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
  const urls = request.mock.calls.map(([url]) => url);
  const abortIndex = request.mock.calls.findIndex(
    ([url, init]) => url === `/api/v1/private/uploads/${oldToken}` && init?.method === 'DELETE',
  );
  const initIndex = urls.indexOf('/api/v1/private/uploads');
  expect(abortIndex).toBeGreaterThan(-1);
  expect(initIndex).toBeGreaterThan(abortIndex);
});
