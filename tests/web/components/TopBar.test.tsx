import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import TopBar from '@/components/TopBar';
import type { SessionInfo } from '@/types';

const mocks = vi.hoisted(() => ({
  deleteJson: vi.fn(),
  navigate: vi.fn(),
  refresh: vi.fn(),
  session: { authenticated: true, username: 'admin', permissions: ['accounts:manage'] } as SessionInfo,
}));

vi.mock('@/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api')>();
  return { ...actual, accountApi: { ...actual.accountApi, logout: mocks.deleteJson } };
});

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => mocks.navigate };
});

vi.mock('@/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/session')>();
  return { ...actual, useSession: () => ({ ready: true, session: mocks.session, refresh: mocks.refresh }) };
});

function renderTopBar() {
  return render(
    <MemoryRouter>
      <TopBar onOpenNav={vi.fn()} />
    </MemoryRouter>,
  );
}

describe('TopBar', () => {
  beforeEach(() => {
    mocks.deleteJson.mockReset().mockResolvedValue({});
    mocks.navigate.mockReset();
    mocks.refresh.mockReset().mockResolvedValue(undefined);
    mocks.session = { authenticated: true, username: 'admin', permissions: ['accounts:manage'] };
  });

  it('shows a retryable error and stays signed in when logout fails', async () => {
    const user = userEvent.setup();
    mocks.deleteJson.mockRejectedValue(new Error('offline'));
    renderTopBar();

    await user.click(screen.getByRole('button', { name: '用户与外观菜单' }));
    await user.click(screen.getByRole('menuitem', { name: '退出登录' }));

    expect(await screen.findByText('未能确认退出，当前会话可能仍然有效。请重试。')).toBeInTheDocument();
    expect(mocks.deleteJson).toHaveBeenCalledOnce();
    expect(mocks.refresh).not.toHaveBeenCalled();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '重试' })).toBeEnabled();
  });

  it('routes storage-only managers to the storage console', async () => {
    const user = userEvent.setup();
    mocks.session = { authenticated: true, username: 'storage', permissions: ['storage:manage'] };
    renderTopBar();

    await user.click(screen.getByRole('button', { name: '用户与外观菜单' }));
    expect(screen.getByRole('menuitem', { name: '管理控制台' })).toHaveAttribute('href', '/admin/storage');
  });
});
