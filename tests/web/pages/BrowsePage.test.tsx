import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter, type NavigateFunction, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import BrowsePage from '@/pages/BrowsePage';
import type { Entry, SessionInfo } from '@/types';

const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  deleteJson: vi.fn(),
  postJson: vi.fn(),
  setActiveTarget: vi.fn(),
  urls: [] as (string | null)[],
  directories: {} as Record<string, Entry[]>,
  directoryErrors: {} as Record<string, string>,
  session: {
    authenticated: true,
    id: 'admin',
    username: 'admin',
    role: 'administrator',
    permissions: ['private:read', 'private:upload', 'private:manage', 'shares:manage', 'publish:manage'],
  },
}));

vi.mock('@/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api')>();
  return { ...actual, api: mocks.api, deleteJson: mocks.deleteJson, postJson: mocks.postJson };
});

vi.mock('@/browse-directory', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/browse-directory')>();
  return {
    ...actual,
    useBrowseDirectory: (url: string | null) => {
      mocks.urls.push(url);
      const path = url ? (new URL(url, 'https://example.test').searchParams.get('path') ?? '') : '';
      return {
        entries: mocks.directories[path] ?? [],
        cursor: null,
        rootMount: { writable: true, namedMounts: [] },
        error: mocks.directoryErrors[path],
        loading: false,
        loadingMore: false,
        loadMore: async () => undefined,
      };
    },
  };
});

vi.mock('@/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/session')>();
  return {
    ...actual,
    useSession: () => ({ ready: true, session: mocks.session as SessionInfo, refresh: async () => undefined }),
  };
});

vi.mock('@/upload-queue', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/upload-queue')>();
  return {
    ...actual,
    useUploadQueue: () =>
      ({
        enqueueFiles: vi.fn(),
        openFilePicker: vi.fn(),
        openFolderPicker: vi.fn(),
        setActiveTarget: mocks.setActiveTarget,
      }) as unknown as ReturnType<typeof actual.useUploadQueue>,
  };
});

const file = (name: string): Entry => ({ type: 'file', name, size: 12, modified: '2026-01-01T00:00:00Z', contentType: 'text/plain' });
const folder = (name: string): Entry => ({ type: 'folder', name });

let navigate: NavigateFunction | undefined;

function TestApp() {
  navigate = useNavigate();
  const location = useLocation();
  return (
    <>
      <div data-testid="location-search">{location.search}</div>
      <Routes>
        <Route path="/private/*" element={<BrowsePage space="private" />} />
      </Routes>
    </>
  );
}

describe('BrowsePage directory-scoped dialogs', () => {
  beforeEach(() => {
    vi.spyOn(window, 'scrollTo').mockImplementation(() => undefined);
    mocks.api.mockReset().mockResolvedValue({});
    mocks.deleteJson.mockReset().mockResolvedValue({});
    mocks.postJson.mockReset().mockResolvedValue({});
    mocks.setActiveTarget.mockClear();
    mocks.urls = [];
    mocks.directoryErrors = {};
    mocks.session = {
      authenticated: true,
      id: 'admin',
      username: 'admin',
      role: 'administrator',
      permissions: ['private:read', 'private:upload', 'private:manage', 'shares:manage', 'publish:manage'],
    };
    mocks.directories = {
      A: [file('same.txt')],
      B: [file('same.txt'), file('only-b.txt')],
    };
  });

  it('keeps creation disabled on a file URL and restores it in the parent directory', async () => {
    const user = userEvent.setup();
    const message = '此路径是文件，无法作为目录打开。';
    mocks.directoryErrors['A/same.txt'] = message;
    render(
      <MemoryRouter initialEntries={['/private/A/same.txt']}>
        <TestApp />
      </MemoryRouter>,
    );

    expect(screen.getByRole('alert')).toHaveTextContent(message);
    expect(screen.queryByText('这个目录是空的')).not.toBeInTheDocument();
    expect(mocks.setActiveTarget).toHaveBeenLastCalledWith(
      expect.objectContaining({ path: 'A/same.txt', canUpload: false, canManage: false }),
    );

    await user.click(screen.getByRole('link', { name: 'A' }));

    expect(await screen.findByRole('button', { name: '打开文件 same.txt' })).toBeInTheDocument();
    expect(mocks.setActiveTarget).toHaveBeenLastCalledWith(expect.objectContaining({ path: 'A', canUpload: true, canManage: true }));
  });

  it('closes an open delete confirmation when the directory changes', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/private/A']}>
        <TestApp />
      </MemoryRouter>,
    );

    await user.click(await screen.findByRole('button', { name: 'same.txt 更多操作' }));
    await user.click(await screen.findByRole('menuitem', { name: '删除' }));
    expect(await screen.findByRole('dialog')).toBeInTheDocument();
    expect(screen.getByText(/确定要删除「same\.txt」/)).toBeInTheDocument();

    await act(async () => navigate?.('/private/B'));

    expect(await screen.findByRole('button', { name: '打开文件 only-b.txt' })).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(mocks.deleteJson).not.toHaveBeenCalled();
  });

  it('ignores ?account= for members and strips it from the URL', async () => {
    mocks.session = {
      authenticated: true,
      id: 'member',
      username: 'member',
      role: 'member',
      permissions: ['private:read'],
    };
    render(
      <MemoryRouter initialEntries={['/private/A?account=someone-else']}>
        <TestApp />
      </MemoryRouter>,
    );

    expect(await screen.findByRole('button', { name: '打开文件 same.txt' })).toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('location-search').textContent).toBe(''));
    expect(mocks.urls.some((url) => url?.includes('account='))).toBe(false);
  });

  it('keeps a touch-built selection sticky even when the primary pointer is fine', () => {
    vi.useFakeTimers();
    try {
      render(
        <MemoryRouter initialEntries={['/private/A']}>
          <TestApp />
        </MemoryRouter>,
      );

      fireEvent.pointerDown(screen.getByRole('button', { name: '打开文件 same.txt' }), {
        pointerId: 1,
        pointerType: 'touch',
        isPrimary: true,
        button: 0,
        clientX: 20,
        clientY: 20,
      });
      act(() => vi.advanceTimersByTime(500));

      expect(screen.getByRole('checkbox', { name: '取消选择 same.txt' })).toBeInTheDocument();
      expect(screen.getByRole('toolbar', { name: '已选项目操作' })).toHaveStyle({ position: 'fixed' });
    } finally {
      vi.useRealTimers();
    }
  });

  it('refuses to open the delete dialog for more than 100 selected entries', async () => {
    const user = userEvent.setup();
    mocks.directories.A = Array.from({ length: 101 }, (_, index) => folder(`dir-${index}`));
    render(
      <MemoryRouter initialEntries={['/private/A']}>
        <TestApp />
      </MemoryRouter>,
    );

    await user.click(await screen.findByRole('button', { name: '打开文件夹 dir-0' }));
    const selectAll = await screen.findAllByRole('button', { name: '全选本页' });
    await user.click(selectAll[0]);
    await user.click(screen.getByRole('button', { name: '删除所选' }));

    expect(await screen.findByText('一次最多删除 100 项，请分批删除。')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(mocks.deleteJson).not.toHaveBeenCalled();
  });
});
