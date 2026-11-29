import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import ConfirmDialog from '@/components/ui/ConfirmDialog';

describe('ConfirmDialog', () => {
  it('renders the title and description and wires both actions', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();
    const onConfirm = vi.fn();

    render(
      <ConfirmDialog
        open
        title="删除文件"
        description="确定要删除该文件吗？"
        confirmLabel="删除"
        cancelLabel="返回"
        onClose={onClose}
        onConfirm={onConfirm}
      />,
    );

    const dialog = screen.getByRole('dialog', { name: '删除文件' });
    expect(within(dialog).getByText('确定要删除该文件吗？')).toBeInTheDocument();

    await user.click(within(dialog).getByRole('button', { name: '返回' }));
    expect(onClose).toHaveBeenCalledTimes(1);

    await user.click(within(dialog).getByRole('button', { name: '删除' }));
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('falls back to the default Chinese labels', () => {
    render(<ConfirmDialog open title="确认操作" description="继续吗？" onClose={vi.fn()} onConfirm={vi.fn()} />);

    const dialog = screen.getByRole('dialog', { name: '确认操作' });
    expect(within(dialog).getByRole('button', { name: '取消' })).toBeInTheDocument();
    expect(within(dialog).getByRole('button', { name: '确认' })).toBeInTheDocument();
  });

  it('disables both actions and ignores Escape while busy', async () => {
    const user = userEvent.setup();
    const onClose = vi.fn();

    render(<ConfirmDialog open busy title="正在删除" description="请稍候。" onClose={onClose} onConfirm={vi.fn()} />);

    const dialog = screen.getByRole('dialog', { name: '正在删除' });
    expect(dialog).toHaveAttribute('aria-busy', 'true');
    expect(within(dialog).getByRole('button', { name: '取消' })).toBeDisabled();

    const confirm = within(dialog).getByRole('button', { name: '确认' });
    expect(confirm).toBeDisabled();
    expect(within(confirm).getByRole('progressbar', { hidden: true })).toBeInTheDocument();

    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('keeps the confirm action available for danger flows', async () => {
    const user = userEvent.setup();
    const onConfirm = vi.fn();

    render(<ConfirmDialog open danger title="删除账号" description="此操作不可撤销。" onClose={vi.fn()} onConfirm={onConfirm} />);

    // The error color is a purely visual prop with no accessible representation, so this asserts the
    // danger variant still exposes the same confirm affordance instead of matching generated classes.
    const confirm = screen.getByRole('button', { name: '确认' });
    expect(confirm).toBeEnabled();
    expect(confirm).toBeVisible();

    await user.click(confirm);
    expect(onConfirm).toHaveBeenCalledTimes(1);
  });

  it('renders nothing when closed', () => {
    render(<ConfirmDialog open={false} title="删除文件" description="确定要删除该文件吗？" onClose={vi.fn()} onConfirm={vi.fn()} />);

    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
  });
});
