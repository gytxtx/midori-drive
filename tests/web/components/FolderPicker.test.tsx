import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import FolderPicker from '@/components/FolderPicker';

const mocks = vi.hoisted(() => ({ api: vi.fn() }));
vi.mock('@/api', () => ({ api: mocks.api }));

describe('FolderPicker', () => {
  beforeEach(() => mocks.api.mockReset());

  it('does not call a partially scanned directory empty and retries the failed cursor', async () => {
    const user = userEvent.setup();
    mocks.api
      .mockResolvedValueOnce({ path: '', entries: [{ type: 'file', name: 'note.txt' }], cursor: 'page-2' })
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce({ path: '', entries: [{ type: 'folder', name: 'photos' }], cursor: null });
    render(<FolderPicker space="public" folder="" onChange={vi.fn()} />);

    expect(await screen.findByText('本页没有子文件夹，继续加载可查看其余目录。')).toBeInTheDocument();
    expect(screen.queryByText('当前目录下没有子文件夹')).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '加载更多目录' }));
    await user.click(await screen.findByRole('button', { name: '重新读取目录' }));
    expect(await screen.findByText('photos')).toBeInTheDocument();
    await waitFor(() => expect(mocks.api).toHaveBeenCalledTimes(3));
    expect(mocks.api.mock.calls[2][0]).toContain('cursor=page-2');
  });
});
