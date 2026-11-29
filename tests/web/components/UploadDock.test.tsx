import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import UploadDock from '@/components/UploadDock';
import type { UploadItem } from '@/upload-queue';

const mocks = vi.hoisted(() => ({
  queue: {
    items: [] as UploadItem[],
    notice: null as string | null,
    busy: false,
    clearNotice: vi.fn(),
    cancelItem: vi.fn(),
    retryItem: vi.fn(),
    removeItem: vi.fn(),
    clearCompleted: vi.fn(),
  },
}));

vi.mock('@/upload-queue', () => ({ useUploadQueue: () => mocks.queue }));

const failed: UploadItem = {
  id: 'failed-upload',
  file: new File(['data'], 'failed.txt'),
  relativePath: 'failed.txt',
  directory: '',
  target: { space: 'public', path: '' },
  status: 'error',
  progress: 0,
  error: '上传失败',
};

describe('UploadDock', () => {
  beforeEach(() => {
    mocks.queue = { ...mocks.queue, items: [failed], notice: null, busy: false };
    vi.clearAllMocks();
  });

  it('hides without clearing failed uploads and restores them when another upload starts', async () => {
    const user = userEvent.setup();
    const { rerender } = render(<UploadDock />);

    await user.click(screen.getByRole('button', { name: '关闭上传队列' }));
    expect(screen.queryByRole('region', { name: '上传队列' })).not.toBeInTheDocument();
    expect(mocks.queue.clearCompleted).not.toHaveBeenCalled();

    mocks.queue = {
      ...mocks.queue,
      items: [...mocks.queue.items, { ...failed, id: 'next', relativePath: 'next.txt', status: 'uploading' }],
      busy: true,
    };
    rerender(<UploadDock />);
    expect(screen.getByText('failed.txt')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '重试上传' })).toBeEnabled();
  });

  it('names progress bars and exposes the disclosure state', () => {
    mocks.queue = { ...mocks.queue, items: [{ ...failed, status: 'uploading', progress: 0.4, error: undefined }], busy: true };
    render(<UploadDock />);

    expect(screen.getByRole('progressbar', { name: 'failed.txt 上传进度' })).toHaveAttribute('aria-valuenow', '40');
    expect(screen.getByRole('button', { name: '收起队列' })).toHaveAttribute('aria-expanded', 'true');
  });

  it('announces the final outcome', () => {
    render(<UploadDock />);
    expect(screen.getByRole('status')).toHaveTextContent('上传结束：0 项成功，1 项失败');
  });
});
