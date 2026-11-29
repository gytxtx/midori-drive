import { act, render, screen } from '@testing-library/react';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import Layout from '@/components/Layout';
import type { SessionInfo } from '@/types';

const mocks = vi.hoisted(() => ({
  api: vi.fn(async () => ({})),
}));

vi.mock('@/api', () => ({ api: mocks.api }));
vi.mock('@/components/Sidebar', () => ({ default: () => null }));
vi.mock('@/components/TopBar', () => ({ default: () => null }));

const session: SessionInfo = {
  authenticated: true,
  id: 'member-1',
  username: 'member',
  role: 'member',
  permissions: ['private:read'],
  mustChangePassword: false,
};

vi.mock('@/session', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/session')>();
  return {
    ...actual,
    useSession: () => ({ ready: true, session, refresh: async () => undefined }),
  };
});

function renderLayout() {
  return render(
    <MemoryRouter initialEntries={['/private']}>
      <Routes>
        <Route element={<Layout />}>
          <Route path="/private" element={<div>private page</div>} />
          <Route path="/account" element={<div>account page</div>} />
        </Route>
      </Routes>
    </MemoryRouter>,
  );
}

describe('Layout password-change fallback', () => {
  beforeEach(() => {
    mocks.api.mockClear();
  });

  it('navigates to the account page when the API reports PASSWORD_CHANGE_REQUIRED', async () => {
    renderLayout();
    expect(screen.getByText('private page')).toBeInTheDocument();

    act(() => {
      window.dispatchEvent(new Event('md-password-change-required'));
    });

    expect(await screen.findByText('account page')).toBeInTheDocument();
  });
});
