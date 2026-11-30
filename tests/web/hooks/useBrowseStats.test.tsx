import { act, renderHook } from '@testing-library/react';
import { expect, it, vi } from 'vitest';
import { api } from '@/api';
import { useBrowseStats } from '@/pages/browse/useBrowseStats';

vi.mock('@/api', () => ({ api: vi.fn().mockResolvedValue({ bytes: 0, files: 0, folders: 0 }) }));

it('refreshes statistics for the current account and directory after an upload', async () => {
  const { result, rerender } = renderHook(
    ({ accountId, path }) => useBrowseStats({ space: 'private', accountId, path, searching: false }),
    { initialProps: { accountId: 'first', path: 'old' } },
  );
  rerender({ accountId: 'second', path: 'new' });
  expect(api).toHaveBeenLastCalledWith('/api/v1/private/statistics?path=new&fresh=0&account=second');

  await act(async () => {
    window.dispatchEvent(
      new CustomEvent('md-upload-done', {
        detail: {
          targets: [
            { space: 'private', accountId: 'first', path: 'old' },
            { space: 'private', accountId: 'first', path: 'new' },
            { space: 'private', accountId: 'second', path: 'newer' },
          ],
        },
      }),
    );
  });
  expect(result.current.reloadToken).toBe(0);
  expect(api).toHaveBeenCalledTimes(2);

  await act(async () => {
    window.dispatchEvent(
      new CustomEvent('md-upload-done', {
        detail: { targets: [{ space: 'private', accountId: 'second', path: 'new/subfolder' }] },
      }),
    );
  });
  expect(result.current.reloadToken).toBe(1);
  expect(api).toHaveBeenLastCalledWith('/api/v1/private/statistics?path=new&fresh=1&account=second');
});
