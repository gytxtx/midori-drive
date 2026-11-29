import { act, render } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api';
import { useBrowseActions } from '@/pages/browse/useBrowseActions';
import { useBrowseDialogs } from '@/pages/browse/useBrowseDialogs';
import type { Entry } from '@/types';

const mocks = vi.hoisted(() => ({
  deleteJson: vi.fn(),
  postJson: vi.fn(),
}));

vi.mock('@/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api')>();
  return { ...actual, deleteJson: mocks.deleteJson, postJson: mocks.postJson };
});

let latest: { dialogs: ReturnType<typeof useBrowseDialogs>; actions: ReturnType<typeof useBrowseActions> } | undefined;

function Harness({
  path,
  loadMore = async () => undefined,
  reload = vi.fn(),
}: {
  path: string;
  loadMore?: () => Promise<void>;
  reload?: () => void;
}) {
  const dialogs = useBrowseDialogs();
  const actions = useBrowseActions({
    space: 'private',
    accountId: undefined,
    path,
    navigate: vi.fn(),
    setQuery: vi.fn(),
    setFilter: vi.fn(),
    sort: 'name',
    setSort: vi.fn(),
    setOrder: vi.fn(),
    replaceSelection: vi.fn(),
    copy: async () => true,
    setSnack: dialogs.setSnack,
    reload,
    loadMore,
    loading: false,
    remoteSearch: '',
    canUseShortcuts: false,
    foreign: false,
    dialogs,
  });
  latest = { dialogs, actions };
  return null;
}

const entry: Entry = { type: 'file', name: 'same.txt', size: 12, modified: '2026-01-01T00:00:00Z', contentType: 'text/plain' };

describe('confirmDelete directory snapshot', () => {
  beforeEach(() => {
    mocks.deleteJson.mockReset().mockResolvedValue({});
    mocks.postJson.mockReset().mockResolvedValue({});
    latest = undefined;
  });

  it('deletes under the directory captured when the dialog opened, not the current render path', async () => {
    const { rerender } = render(<Harness path="A" />);
    act(() => latest?.dialogs.openDelete('A', [entry]));
    expect(latest?.dialogs.pendingDelete).toEqual({ path: 'A', entries: [entry] });

    // Simulate a directory change that did not run the reset effect, so the dialog stays open with stale entries.
    rerender(<Harness path="B" />);
    await act(async () => {
      await latest?.actions.confirmDelete();
    });

    expect(mocks.deleteJson).toHaveBeenCalledWith('/api/private/file', { path: 'A/same.txt', folder: false });
    expect(latest?.dialogs.pendingDelete).toBeNull();
  });

  it('uses the new directory for a confirmation opened after navigating', async () => {
    const { rerender } = render(<Harness path="A" />);
    rerender(<Harness path="B" />);
    act(() => latest?.dialogs.openDelete('B', [entry]));
    await act(async () => {
      await latest?.actions.confirmDelete();
    });

    expect(mocks.deleteJson).toHaveBeenCalledWith('/api/private/file', { path: 'B/same.txt', folder: false });
  });

  it('refuses a bulk delete above the shared 100 item limit', async () => {
    const items = Array.from({ length: 101 }, (_, index) => ({ ...entry, name: `f${index}.txt` })) as Entry[];
    render(<Harness path="A" />);
    act(() => latest?.dialogs.openDelete('A', items));
    await act(async () => {
      await latest?.actions.confirmDelete();
    });

    expect(mocks.deleteJson).not.toHaveBeenCalled();
    expect(latest?.dialogs.snack).toEqual({ message: '一次最多删除 100 项，请分批删除。', severity: 'error' });
    expect(latest?.dialogs.pendingDelete).not.toBeNull();
  });
});

describe('advanceDirectory recovery', () => {
  it('restarts the listing when its pagination cursor has expired', async () => {
    const reload = vi.fn();
    render(<Harness path="A" reload={reload} loadMore={async () => Promise.reject(new ApiError(400, 'BAD_CURSOR'))} />);

    await act(async () => latest?.actions.advanceDirectory());

    expect(reload).toHaveBeenCalledOnce();
    expect(latest?.dialogs.snack).toEqual({ message: '目录已更新，已重新加载。', severity: 'success' });
  });

  it('reports other pagination failures without discarding the current listing', async () => {
    const reload = vi.fn();
    render(<Harness path="A" reload={reload} loadMore={async () => Promise.reject(new ApiError(500, 'INTERNAL'))} />);

    await act(async () => latest?.actions.advanceDirectory());

    expect(reload).not.toHaveBeenCalled();
    expect(latest?.dialogs.snack).toEqual({ message: '加载失败', severity: 'error' });
  });
});
