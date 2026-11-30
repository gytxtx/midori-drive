import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api';
import SharePage from '@/pages/SharePage';

const mocks = vi.hoisted(() => ({
  api: vi.fn(),
  unlock: vi.fn(),
}));

vi.mock('@/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api')>();
  return { ...actual, api: mocks.api, sharingApi: { ...actual.sharingApi, unlock: mocks.unlock } };
});

vi.mock('react-router-dom', async () => {
  const { createElement, forwardRef } = await import('react');
  const Link = forwardRef<HTMLAnchorElement, { to?: string; children?: ReactNode }>(function MockLink({ to, children }, ref) {
    return createElement('a', { ref, href: typeof to === 'string' ? to : undefined }, children);
  });
  return { Link, useParams: () => ({ id: 'abc123' }) };
});

vi.mock('@/config', () => ({
  useConfig: () => ({ siteName: '测试网盘', passwordMinLength: 10, maxUploadBytes: 1024, partSize: 1024 }),
}));

const file = { name: 'notes.txt', size: 512, contentType: 'text/plain' };

describe('SharePage', () => {
  beforeEach(() => {
    mocks.api.mockReset();
    mocks.unlock.mockReset().mockResolvedValue(undefined);
  });

  it('shows the loading state while the share metadata is pending', () => {
    mocks.api.mockReturnValue(new Promise(() => undefined));

    render(<SharePage />);

    expect(screen.getByRole('progressbar', { name: '正在打开分享链接' })).toBeInTheDocument();
    expect(screen.getByText('正在读取分享信息…')).toBeInTheDocument();
  });

  it('browses a shared directory and downloads from the share endpoint', async () => {
    const user = userEvent.setup();
    mocks.api
      .mockResolvedValueOnce({ directory: { name: '资料' } })
      .mockResolvedValueOnce({ entries: [{ type: 'folder', name: 'nested' }], cursor: null })
      .mockResolvedValueOnce({ entries: [{ type: 'file', name: 'notes.txt', size: 12 }], cursor: null });

    render(<SharePage />);
    expect(await screen.findByRole('heading', { name: '资料' })).toBeInTheDocument();
    await user.click(await screen.findByRole('button', { name: '打开文件夹 nested' }));
    expect(await screen.findByRole('link', { name: '下载 notes.txt' })).toHaveAttribute(
      'href',
      '/api/v1/shares/abc123/content?path=nested%2Fnotes.txt',
    );
    expect(screen.getByRole('button', { name: '上一级' })).toBeInTheDocument();
    expect(mocks.api).toHaveBeenLastCalledWith('/api/v1/shares/abc123/entries?path=nested', expect.anything());
  });

  it('explains when the share link is unavailable', async () => {
    mocks.api.mockRejectedValue(new ApiError(404, 'SHARE_NOT_FOUND'));

    render(<SharePage />);

    expect(await screen.findByRole('heading', { name: '分享链接不可用' })).toBeInTheDocument();
    expect(screen.getByText('该链接可能已过期、被撤销，或原文件已被移除。')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '前往公开区' })).toHaveAttribute('href', '/');
  });

  it('requires a password and unlocks the share', async () => {
    const user = userEvent.setup();
    mocks.api.mockRejectedValueOnce(new ApiError(401, 'SHARE_PASSWORD_REQUIRED')).mockResolvedValueOnce({ file: file });

    render(<SharePage />);

    expect(await screen.findByRole('heading', { name: '此分享受密码保护' })).toBeInTheDocument();

    const unlock = screen.getByRole('button', { name: '解锁分享' });
    expect(unlock).toBeDisabled();

    await user.type(screen.getByLabelText('分享密码'), 'open-sesame');
    expect(unlock).toBeEnabled();
    await user.click(unlock);

    await waitFor(() => {
      expect(mocks.unlock).toHaveBeenCalledWith('abc123', 'open-sesame');
    });
    expect(await screen.findByRole('heading', { name: 'notes.txt' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: '下载文件' })).toHaveAttribute('href', '/api/v1/shares/abc123/content');
    expect(screen.getByRole('button', { name: '在线预览' })).toBeInTheDocument();
  });

  it('reports a wrong share password', async () => {
    const user = userEvent.setup();
    mocks.api.mockRejectedValueOnce(new ApiError(401, 'SHARE_PASSWORD_REQUIRED'));
    mocks.unlock.mockRejectedValue(new ApiError(403, 'WRONG_SHARE_PASSWORD'));

    render(<SharePage />);

    expect(await screen.findByRole('heading', { name: '此分享受密码保护' })).toBeInTheDocument();
    await user.type(screen.getByLabelText('分享密码'), 'nope');
    await user.click(screen.getByRole('button', { name: '解锁分享' }));

    expect(await screen.findByText('分享密码不正确。')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '解锁分享' })).toBeInTheDocument();
  });

  it('retries after a connection error', async () => {
    const user = userEvent.setup();
    mocks.api.mockRejectedValueOnce(new Error('network down')).mockResolvedValueOnce({ file: file });

    render(<SharePage />);

    expect(await screen.findByText('暂时无法读取分享链接。')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: '重试' }));

    expect(await screen.findByRole('heading', { name: 'notes.txt' })).toBeInTheDocument();
    expect(mocks.api).toHaveBeenCalledTimes(2);
  });
});
