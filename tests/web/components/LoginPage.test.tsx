import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { ApiError } from '@/api';
import LoginPage from '@/pages/LoginPage';

const mocks = vi.hoisted(() => ({
  postJson: vi.fn(),
  loginWithPasskey: vi.fn(),
  passkeysSupported: vi.fn(),
  navigate: vi.fn(),
  refresh: vi.fn(),
}));

vi.mock('@/api', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/api')>();
  return { ...actual, postJson: mocks.postJson };
});

vi.mock('react-router-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-router-dom')>();
  return { ...actual, useNavigate: () => mocks.navigate };
});

vi.mock('@/session', () => ({
  useSession: () => ({ ready: true, session: { authenticated: false }, refresh: mocks.refresh }),
}));

vi.mock('@/passkeys', () => ({
  loginWithPasskey: mocks.loginWithPasskey,
  passkeysSupported: mocks.passkeysSupported,
}));

vi.mock('@/config', () => ({
  useConfig: () => ({ siteName: '测试网盘', passwordMinLength: 10, maxUploadBytes: 1024, partSize: 1024 }),
}));

function renderLoginPage() {
  return render(
    <MemoryRouter>
      <LoginPage />
    </MemoryRouter>,
  );
}

describe('LoginPage', () => {
  beforeEach(() => {
    mocks.postJson.mockReset().mockResolvedValue({ mustChangePassword: false });
    mocks.loginWithPasskey.mockReset().mockResolvedValue(undefined);
    mocks.passkeysSupported.mockReset().mockReturnValue(true);
    mocks.navigate.mockReset();
    mocks.refresh.mockReset().mockResolvedValue(undefined);
  });

  it('renders the username and password fields', () => {
    renderLoginPage();

    expect(screen.getByRole('heading', { name: '登录 测试网盘' })).toBeInTheDocument();
    expect(screen.getByLabelText('用户名')).toBeInTheDocument();
    expect(screen.getByLabelText('密码')).toHaveAttribute('type', 'password');
    expect(screen.getByRole('button', { name: '登录' })).toBeDisabled();
  });

  it('submits the credentials and navigates to the default private area', async () => {
    const user = userEvent.setup();
    renderLoginPage();

    await user.type(screen.getByLabelText('用户名'), 'admin');
    await user.type(screen.getByLabelText('密码'), 'secret-passphrase');

    const submit = screen.getByRole('button', { name: '登录' });
    expect(submit).toBeEnabled();
    await user.click(submit);

    await waitFor(() => {
      expect(mocks.postJson).toHaveBeenCalledWith('/api/admin/login', { username: 'admin', password: 'secret-passphrase' });
    });
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).toHaveBeenCalledWith('/private', { replace: true });
  });

  it('shows the error message when the login request fails', async () => {
    const user = userEvent.setup();
    mocks.postJson.mockRejectedValue(new ApiError(401, 'INVALID_CREDENTIALS'));
    renderLoginPage();

    await user.type(screen.getByLabelText('用户名'), 'admin');
    await user.type(screen.getByLabelText('密码'), 'wrong-password');
    await user.click(screen.getByRole('button', { name: '登录' }));

    expect(await screen.findByText('用户名或密码不正确。')).toBeInTheDocument();
    expect(mocks.navigate).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: '登录' })).toBeEnabled();
  });

  it('shows the passkey entry point when the browser supports passkeys', () => {
    renderLoginPage();

    expect(screen.getByRole('button', { name: '使用通行密钥' })).toBeInTheDocument();
    expect(screen.queryByText('当前浏览器不支持通行密钥，请使用密码登录')).not.toBeInTheDocument();
  });

  it('explains when passkeys are unsupported', () => {
    mocks.passkeysSupported.mockReturnValue(false);
    renderLoginPage();

    expect(screen.getByText('当前浏览器不支持通行密钥，请使用密码登录')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: '使用通行密钥' })).toBeDisabled();
  });

  it('logs in with a passkey after a username is entered', async () => {
    const user = userEvent.setup();
    renderLoginPage();

    await user.type(screen.getByLabelText('用户名'), 'admin');
    await user.click(screen.getByRole('button', { name: '使用通行密钥' }));

    await waitFor(() => {
      expect(mocks.loginWithPasskey).toHaveBeenCalledWith('admin');
    });
    expect(mocks.refresh).toHaveBeenCalledTimes(1);
    expect(mocks.navigate).toHaveBeenCalledWith('/private', { replace: true });
  });
});
