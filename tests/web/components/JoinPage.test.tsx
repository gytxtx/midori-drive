import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import JoinPage from '@/pages/JoinPage';

vi.mock('@/session', () => ({ useSession: () => ({ refresh: vi.fn() }) }));
vi.mock('@/config', () => ({ useConfig: () => ({ siteName: '测试网盘', passwordMinLength: 10 }) }));

describe('JoinPage', () => {
  it('associates a password mismatch with the confirmation field and focuses it', async () => {
    const user = userEvent.setup();
    render(
      <MemoryRouter initialEntries={['/join?code=invite']}>
        <JoinPage />
      </MemoryRouter>,
    );

    await user.type(screen.getByLabelText('用户名'), 'new-user');
    await user.type(screen.getByLabelText('密码'), 'long-password');
    await user.click(screen.getByRole('button', { name: '创建账号并登录' }));

    const confirm = screen.getByLabelText('确认密码');
    expect(confirm).toHaveAttribute('aria-invalid', 'true');
    expect(confirm).toHaveAccessibleDescription('两次输入的密码不一致。');
    expect(confirm).toHaveFocus();
  });
});
